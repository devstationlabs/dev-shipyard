import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { currentUser } from "@/lib/users/session.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { PROJECT_ID, RuleError, pid } from "@/lib/hackathons/model";
import { IMAGE_MAX_BYTES, sniffImage } from "@/lib/hackathons/projects";
import { changeProject, readProject } from "@/lib/hackathons/projects.server";
import { hackathonStore } from "@/lib/hackathons/store.server";
import {
  IMAGE_ID,
  UPLOADS_MAX,
  UPLOAD_BYTES_MAX,
  forgetUpload,
  imageStore,
  listUploads,
  mayDeleteImage,
  noteUpload,
  projectOfImage,
  readImage,
  saveImage,
  tombstoneImage,
  type StoredImage,
} from "@/lib/hackathons/project-images.server";

// Screenshots uploaded for projects (lib/hackathons/project-images.server.ts).
//
// POST   /api/project-images  multipart: file, project?  -> { url }
//        signed in (and on the project's team, when one is named: a project
//        being created has no id yet); PNG, JPEG, WebP or GIF up to 3 MB,
//        recognised from the bytes themselves (never the name or claimed
//        type, and never SVG, which can carry script)
//        Every upload is indexed under its uploader first (an upload that
//        cannot be indexed fails), and counts against the account's quota:
//        UPLOADS_MAX images, UPLOAD_BYTES_MAX bytes (deleting gives it back)
// GET    /api/project-images?mine=1&cursor=…             -> { uploads, nextCursor,
//        count, bytes, max }  signed in: your uploads, newest first, 24 a page
// GET    /api/project-images?id=img-…                    -> the image
//        served with its sniffed type, nosniff and a CSP that allows nothing;
//        cached for a few minutes only, so a deleted image stops showing soon
// DELETE /api/project-images  { id } or ?id=img-…        -> { ok: true }
//        signed in; the uploader, or anyone on the team of the project it
//        was uploaded for. The record becomes a tombstone (its bytes are
//        overwritten) and GET answers 404 from then on. The image is also
//        taken off that project's screenshots.
//
// Bytes live in Netlify Blobs (a folder off Netlify), base64 in a small JSON
// record with who uploaded them for which project.

const HOUR = 60 * 60 * 1000;

const fail = (status: number, message: string) =>
  Response.json({ ok: false, message }, { status, headers: { "cache-control": "no-store" } });

function newImageId(): string {
  return `img-${Array.from(crypto.getRandomValues(new Uint8Array(12)))
    .map((b) => b.toString(36).padStart(2, "0"))
    .join("")}`;
}

const deleteSchema = z.object({ id: z.string().regex(IMAGE_ID) });

export const Route = createFileRoute("/api/project-images")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.has("mine")) {
          const user = await currentUser(request);
          if (!user?.emailVerified) return fail(401, "Sign in to DevStation Hackathons first.");
          if (!checkRateLimit(`img-list:${pid(user.id)}`, 600, HOUR))
            return fail(429, "Too many requests. Try again later.");
          const hackStore = await hackathonStore();
          if (!hackStore) return fail(503, "Images are not available on this deployment.");
          const offset = Math.max(Math.floor(Number(params.get("cursor")) || 0), 0);
          const page = await listUploads(hackStore, user.id, offset, 24);
          return Response.json(
            {
              ok: true,
              uploads: page.items.map((x) => ({ ...x, url: `/api/project-images?id=${x.id}` })),
              nextCursor: page.next === null ? null : String(page.next),
              count: page.count,
              bytes: page.bytes,
              max: { count: UPLOADS_MAX, bytes: UPLOAD_BYTES_MAX },
            },
            { headers: { "cache-control": "no-store" } },
          );
        }
        const id = params.get("id") ?? "";
        if (!IMAGE_ID.test(id)) return fail(404, "No such image.");
        if (!(await imageStore())) return fail(503, "Images are not available on this deployment.");
        const img = await readImage(id);
        if (!img) return fail(404, "No such image.");
        const bytes = Uint8Array.from(Buffer.from(img.data, "base64"));
        return new Response(bytes, {
          headers: {
            "content-type": img.type,
            "content-length": String(bytes.length),
            "cache-control": "public, max-age=300",
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; sandbox",
            "cross-origin-resource-policy": "same-site",
            "content-disposition": "inline",
          },
        });
      },

      POST: async ({ request }) => {
        const user = await currentUser(request);
        if (!user?.emailVerified) return fail(401, "Sign in to DevStation Hackathons first.");
        const me = pid(user.id);
        if (
          !checkRateLimit(`img:${me}`, 40, HOUR) ||
          !checkRateLimit(`img-ip:${clientKeyFromRequest(request)}`, 80, HOUR)
        )
          return fail(429, "Too many uploads. Try again later.");
        const declared = Number(request.headers.get("content-length") ?? "0");
        if (declared > IMAGE_MAX_BYTES + 64 * 1024) return fail(413, "Images can be up to 3 MB.");

        const form = await request.formData().catch(() => null);
        const file = form?.get("file");
        const projectId = String(form?.get("project") ?? "");
        if (!form || !(file instanceof Blob)) return fail(400, "Choose an image to upload.");
        if (projectId && !PROJECT_ID.test(projectId)) return fail(400, "No such project.");
        if (file.size > IMAGE_MAX_BYTES) return fail(413, "Images can be up to 3 MB.");
        if (file.size === 0) return fail(400, "That file is empty.");

        const hackStore = await hackathonStore();
        // Every upload must be indexed under its uploader (account deletion
        // and the account page find them there).
        if (!hackStore) return fail(503, "Images are not available on this deployment.");
        if (projectId) {
          const project = await readProject(hackStore, projectId);
          if (!project) return fail(404, "No such project.");
          if (project.owner !== me && !project.members.includes(me))
            return fail(403, "Only the project's team can add images.");
        }

        const bytes = new Uint8Array(await file.arrayBuffer());
        const type = sniffImage(bytes);
        if (!type) return fail(415, "Use a PNG, JPEG, WebP or GIF image.");

        if (!(await imageStore())) return fail(503, "Images are not available on this deployment.");
        const id = newImageId();
        const record: StoredImage = {
          type,
          data: Buffer.from(bytes).toString("base64"),
          by: me,
          project: projectId,
          at: Date.now(),
          size: bytes.length,
        };
        // Indexed (and counted against the quota) before it is saved, so no
        // image is ever kept that its uploader cannot find again.
        try {
          await noteUpload(hackStore, me, {
            id,
            at: record.at,
            size: record.size!,
            project: projectId,
          });
        } catch (err) {
          if (err instanceof RuleError) return fail(err.status, err.message);
          console.error("project-images: upload not indexed:", err);
          return fail(500, "Could not upload that image. Try again.");
        }
        try {
          await saveImage(id, record);
        } catch (err) {
          console.error("project-images: upload not saved:", err);
          await forgetUpload(hackStore, me, id).catch(() => undefined);
          return fail(500, "Could not upload that image. Try again.");
        }
        return Response.json({ ok: true, url: `/api/project-images?id=${id}` });
      },

      DELETE: async ({ request }) => {
        const user = await currentUser(request);
        if (!user?.emailVerified) return fail(401, "Sign in to DevStation Hackathons first.");
        const me = pid(user.id);
        if (!checkRateLimit(`img-del:${me}`, 120, HOUR))
          return fail(429, "Too many deletions. Try again later.");
        const fromQuery = new URL(request.url).searchParams.get("id");
        const body = fromQuery ? { id: fromQuery } : await request.json().catch(() => null);
        const parsed = deleteSchema.safeParse(body);
        if (!parsed.success) return fail(404, "No such image.");
        const { id } = parsed.data;
        if (!(await imageStore())) return fail(503, "Images are not available on this deployment.");
        const img = await readImage(id);
        const hackStore = await hackathonStore();
        if (!img) {
          // Already deleted: if it is still on your list of uploads, take it off.
          if (hackStore && (await forgetUpload(hackStore, me, id)))
            return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
          return fail(404, "No such image.");
        }
        const project = await projectOfImage(hackStore, img);
        if (!mayDeleteImage(img, me, project))
          return fail(403, "Only whoever uploaded it, or the project's team, can delete an image.");
        await tombstoneImage(id, img, Date.now());
        // Take it off the project's screenshots and logo too, so no page shows a hole.
        const url = `/api/project-images?id=${id}`;
        if (hackStore && project && (project.images.includes(url) || project.logo === url))
          await changeProject(hackStore, project.id, (p) => ({
            ...p,
            images: p.images.filter((x) => x !== url),
            logo: p.logo === url ? "" : (p.logo ?? ""),
          })).catch((err) => console.error("project-images: project not updated:", err));
        return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
      },
    },
  },
});
