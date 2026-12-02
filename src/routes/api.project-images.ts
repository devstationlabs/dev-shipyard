import { createFileRoute } from "@tanstack/react-router";
import { join } from "node:path";
import { currentUser } from "@/lib/users/session.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { PROJECT_ID, pid } from "@/lib/hackathons/model";
import { IMAGE_MAX_BYTES, sniffImage, type ImageType } from "@/lib/hackathons/projects";
import { readProject } from "@/lib/hackathons/projects.server";
import { hackathonStore } from "@/lib/hackathons/store.server";
import { namedStore } from "@/lib/marketplace/listing-storage.server";

// Screenshots uploaded for projects.
//
// POST /api/project-images  multipart: file, project?  -> { url }
//      signed in (and on the project's team, when one is named: a project
//      being created has no id yet); PNG, JPEG, WebP or GIF up to 3 MB,
//      recognised from the bytes themselves (never the name or claimed type,
//      and never SVG, which can carry script)
// GET  /api/project-images?id=img-…                      -> the image
//      served with its sniffed type, nosniff and a CSP that allows nothing,
//      cached for good (an id never changes what it points at)
//
// Bytes live in Netlify Blobs (a folder off Netlify), base64 in a small JSON
// record with who uploaded them for which project.

const HOUR = 60 * 60 * 1000;
const IMAGE_ID = /^img-[a-z0-9]{16,40}$/;

interface Stored {
  type: ImageType;
  data: string;
  by: string;
  project: string;
  at: number;
}

function imageStore() {
  // Tests and local runs keep images beside their other records.
  const records = process.env.DEVSTATION_RECORDS_DIR;
  if (records && !process.env.PROJECT_IMAGES_DIR)
    process.env.PROJECT_IMAGES_DIR = join(records, "project-images");
  return namedStore("project-images", "PROJECT_IMAGES_DIR", "project-images");
}

const fail = (status: number, message: string) => Response.json({ ok: false, message }, { status });

function newImageId(): string {
  return `img-${Array.from(crypto.getRandomValues(new Uint8Array(12)))
    .map((b) => b.toString(36).padStart(2, "0"))
    .join("")}`;
}

export const Route = createFileRoute("/api/project-images")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const id = new URL(request.url).searchParams.get("id") ?? "";
        if (!IMAGE_ID.test(id)) return fail(404, "No such image.");
        const store = await imageStore();
        if (!store) return fail(503, "Images are not available on this deployment.");
        const raw = await store.read(`${id}.json`);
        if (!raw) return fail(404, "No such image.");
        const img = JSON.parse(raw) as Stored;
        const bytes = Uint8Array.from(Buffer.from(img.data, "base64"));
        return new Response(bytes, {
          headers: {
            "content-type": img.type,
            "content-length": String(bytes.length),
            "cache-control": "public, max-age=31536000, immutable",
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

        if (projectId) {
          const hackStore = await hackathonStore();
          const project = hackStore ? await readProject(hackStore, projectId) : null;
          if (!project) return fail(404, "No such project.");
          if (project.owner !== me && !project.members.includes(me))
            return fail(403, "Only the project's team can add images.");
        }

        const bytes = new Uint8Array(await file.arrayBuffer());
        const type = sniffImage(bytes);
        if (!type) return fail(415, "Use a PNG, JPEG, WebP or GIF image.");

        const store = await imageStore();
        if (!store) return fail(503, "Images are not available on this deployment.");
        const id = newImageId();
        const record: Stored = {
          type,
          data: Buffer.from(bytes).toString("base64"),
          by: me,
          project: projectId,
          at: Date.now(),
        };
        await store.write(`${id}.json`, JSON.stringify(record));
        return Response.json({ ok: true, url: `/api/project-images?id=${id}` });
      },
    },
  },
});
