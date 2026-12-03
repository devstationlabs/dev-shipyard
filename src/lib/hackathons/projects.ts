// Projects: what a builder made, on its own page, independent of any one
// hackathon (a Devpost project, a DoraHacks BUIDL). A project is created and
// edited as a draft, published to the gallery, liked by other builders, and
// submitted to hackathons: each submission is a copy of the project made at
// that moment (the event's rules apply to it), linked back here.
//
// Who may do what:
//   owner     edits, publishes, deletes, invites teammates, removes them
//   members   teammates who accepted an invitation while signed in: edit
//   anyone    sees published projects and likes them (signed in)
// Drafts are seen by the owner and members only.
//
// Everything here is pure; projects.server.ts stores it and the API applies
// these functions with compare-and-swap.

import { z } from "zod";
import { PROJECT_ID, RuleError, pid } from "./model";

export const PROJECT_TEAM_MAX = 10;
export const PROJECT_IMAGES_MAX = 6;
export const PROJECTS_PER_OWNER = 50;

const text = (max: number) => z.string().trim().max(max);
const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .url("Enter a full link starting with https://")
  .refine((u) => u.startsWith("https://"), "Links must start with https://");
const optionalUrl = z.union([httpsUrl, z.literal("")]).default("");

/** A social handle typed as "@name", "name" or a profile link: kept as the
 *  bare handle so it can only ever link to the network's own site. */
const handle = (pattern: RegExp, hosts: string[], what: string) =>
  z
    .string()
    .trim()
    .max(120)
    .transform((raw) => {
      let v = raw.trim();
      for (const h of hosts) {
        const m = v.match(
          new RegExp(`^(?:https?://)?(?:www\\.)?${h.replace(".", "\\.")}/(.+?)/?$`, "i"),
        );
        if (m) v = m[1];
      }
      return v.replace(/^@/, "");
    })
    .refine((v) => v === "" || pattern.test(v), `Not a valid ${what} handle`)
    .default("");

export const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;
export const TELEGRAM_HANDLE = /^[A-Za-z0-9_]{5,32}$/;
export const DISCORD_HANDLE = /^[a-z0-9_.]{2,32}$/;
const xHandle = handle(X_HANDLE, ["x.com", "twitter.com"], "X");
const telegramHandle = handle(TELEGRAM_HANDLE, ["t.me", "telegram.me"], "Telegram");
const discordHandle = handle(DISCORD_HANDLE, [], "Discord");

/** How to reach the builder, shown on the project page. */
export const contactSchema = z
  .object({
    name: text(80).default(""),
    telegram: telegramHandle,
    discord: discordHandle,
    x: xHandle,
  })
  .default({ name: "", telegram: "", discord: "", x: "" });
export type BuilderContact = z.output<typeof contactSchema>;

export const PROJECT_DESCRIPTION_MAX = 20_000;

export const projectInputSchema = z.object({
  title: text(120).min(3, "Give the project a name"),
  /** The short description: one line shown on cards and under the title. */
  tagline: text(200).default(""),
  /** The full description, in Markdown (GitHub flavour). Rendered without
   *  raw HTML, so nothing typed here can run as script. */
  description: text(PROJECT_DESCRIPTION_MAX).default(""),
  /** The project's own X account. */
  projectX: xHandle,
  contact: contactSchema,
  /** Feedback for the organisers and DevStation: the team and the organisers
   *  of hackathons it is entered in see it, nobody else. */
  feedback: text(3000).default(""),
  /** Technologies, e.g. Solidity, React, QIEDEX. */
  builtWith: z.array(text(30).min(1)).max(12, "At most 12 technologies").default([]),
  appUrl: optionalUrl,
  repoUrl: optionalUrl,
  videoUrl: optionalUrl,
  /** The project's logo: an image uploaded to DevStation, or "" for none. */
  logo: z
    .union([
      z
        .string()
        .trim()
        .regex(
          /^\/api\/project-images\?id=img-[a-z0-9]{16,40}$/,
          "Upload the logo here: links to images elsewhere are not used",
        ),
      z.literal(""),
    ])
    .default(""),
  /** Screenshots: images uploaded to DevStation, or https links. */
  images: z
    .array(z.union([z.string().regex(/^\/api\/project-images\?id=img-[a-z0-9]{16,40}$/), httpsUrl]))
    .max(PROJECT_IMAGES_MAX, `At most ${PROJECT_IMAGES_MAX} images`)
    .default([]),
  chainId: z.union([z.literal(1983), z.literal(1990), z.literal(0)]).default(0),
  contract: z
    .union([z.string().regex(/^0x[a-fA-F0-9]{40}$/, "Not a contract address"), z.literal("")])
    .default(""),
});
export type ProjectInput = z.output<typeof projectInputSchema>;

export interface ProjectSubmission {
  eventId: string;
  eventTitle: string;
  submissionId: string;
  at: number;
}

export interface Project extends ProjectInput {
  id: string;
  owner: string;
  /** Teammates invited by the owner (account ids). */
  invited: string[];
  /** Invitees who accepted while signed in. */
  members: string[];
  published: boolean;
  likes: string[];
  submissions: ProjectSubmission[];
  createdAt: number;
  updatedAt: number;
}

/** What a project's page shows to `viewer`, or null when they may not see it.
 *  The team sees every hackathon the project was entered in; anyone else only
 *  `shown`: the entries whose build is public now (public-builds.server.ts
 *  works them out), none when not given. */
export function viewProject(p: Project, viewer: string | null, shown: ProjectSubmission[] = []) {
  const me = viewer ? pid(viewer) : null;
  const owner = me === p.owner;
  const member = !!me && p.members.includes(me);
  if (!p.published && !owner && !member) return null;
  return {
    ...p,
    likes: undefined,
    likeCount: p.likes.length,
    liked: !!me && p.likes.includes(me),
    // Pending invitations: the team sees them; an invitee sees their own.
    invited: owner || member ? p.invited : me && p.invited.includes(me) ? [me] : [],
    role: owner ? ("owner" as const) : member ? ("member" as const) : ("viewer" as const),
    // A build only submitted is not public, not even as "entered in".
    submissions: owner || member ? p.submissions : shown,
    // Private to the team.
    feedback: owner || member ? (p.feedback ?? "") : "",
    contact: p.contact ?? { name: "", telegram: "", discord: "", x: "" },
    projectX: p.projectX ?? "",
    logo: p.logo ?? "",
  };
}
export type ProjectView = NonNullable<ReturnType<typeof viewProject>>;

/** The gallery's line for a published project. `hackathons` is stored as the
 *  number of hackathons it was entered in; the API answers with the number
 *  whose build is public instead (see viewProject). */
export function projectSummary(p: Project) {
  return {
    id: p.id,
    title: p.title,
    tagline: p.tagline,
    owner: p.owner,
    members: p.members,
    builtWith: p.builtWith,
    image: p.images[0] ?? "",
    // Only when set, so summaries of projects without one stay as they were.
    ...(p.logo ? { logo: p.logo } : {}),
    likeCount: p.likes.length,
    hackathons: p.submissions.length,
    updatedAt: p.updatedAt,
    createdAt: p.createdAt,
  };
}
export type ProjectSummary = ReturnType<typeof projectSummary>;

const canEdit = (p: Project, by: string) => p.owner === pid(by) || p.members.includes(pid(by));

/** A YouTube or Vimeo link as a privacy-friendly embed address, or null. */
export function videoEmbed(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^(www|m)\./, "");
  const id = (s: string | null | undefined) => (s && /^[A-Za-z0-9_-]{6,20}$/.test(s) ? s : null);
  let yt: string | null = null;
  if (host === "youtu.be") yt = id(u.pathname.slice(1).split("/")[0]);
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") yt = id(u.searchParams.get("v"));
    else {
      const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
      yt = id(m?.[1]);
    }
  }
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt}?rel=0`;
  // Vimeo: vimeo.com/<id> (and /<id>/<hash> for an unlisted video),
  // vimeo.com/channels/<name>/<id>, vimeo.com/groups/<name>/videos/<id>,
  // vimeo.com/showcase/<n>/video/<id>, and the player's own address,
  // player.vimeo.com/video/<id> (with ?h=<hash> when unlisted).
  let vimeo: RegExpMatchArray | null = null;
  if (host === "vimeo.com")
    vimeo =
      u.pathname.match(/^\/(\d{5,12})(?:\/([0-9a-f]{6,20}))?\/?$/) ??
      u.pathname.match(
        /^\/(?:channels\/[\w-]{1,60}|groups\/[\w-]{1,60}\/videos|showcase\/\d{1,12}\/video|video)\/(\d{5,12})\/?$/,
      );
  else if (host === "player.vimeo.com") vimeo = u.pathname.match(/^\/video\/(\d{5,12})\/?$/);
  if (vimeo) {
    const hash = vimeo[2] ?? u.searchParams.get("h");
    const h = hash && /^[0-9a-f]{6,20}$/.test(hash) ? `h=${hash}&` : "";
    return `https://player.vimeo.com/video/${vimeo[1]}?${h}dnt=1`;
  }
  return null;
}

export function createProject(input: ProjectInput, by: string, id: string, now: number): Project {
  return {
    ...cleanInput(input),
    id,
    owner: pid(by),
    invited: [],
    members: [],
    published: false,
    likes: [],
    submissions: [],
    createdAt: now,
    updatedAt: now,
  };
}

function cleanInput(input: ProjectInput): ProjectInput {
  return {
    ...input,
    builtWith: [...new Set(input.builtWith.map((t) => t.trim()).filter(Boolean))],
    images: [...new Set(input.images)],
    contract: input.chainId ? input.contract : "",
  };
}

export function editProject(p: Project, by: string, input: ProjectInput, now: number): Project {
  if (!canEdit(p, by)) throw new RuleError(403, "Only the project's team can edit it.");
  return { ...p, ...cleanInput(input), updatedAt: now };
}

export function publishProject(p: Project, by: string, published: boolean, now: number): Project {
  if (p.owner !== pid(by)) throw new RuleError(403, "Only the project's owner can publish it.");
  if (published && p.description.trim().length < 20)
    throw new RuleError(400, "Describe the project in a sentence or two before publishing it.");
  return { ...p, published, updatedAt: now };
}

export function inviteToProject(p: Project, by: string, people: string[], now: number): Project {
  if (p.owner !== pid(by)) throw new RuleError(403, "Only the project's owner invites teammates.");
  const invited = [...new Set(people.map(pid).filter((x) => x !== p.owner))];
  if (invited.length > PROJECT_TEAM_MAX)
    throw new RuleError(400, `A project has at most ${PROJECT_TEAM_MAX} teammates.`);
  return {
    ...p,
    invited,
    // Taking someone off the list removes them from the team.
    members: p.members.filter((m) => invited.includes(m)),
    updatedAt: now,
  };
}

export function joinProject(p: Project, by: string, now: number): Project {
  const me = pid(by);
  if (!p.invited.includes(me)) throw new RuleError(403, "You were not invited to this project.");
  if (p.members.includes(me)) return p;
  return { ...p, members: [...p.members, me], updatedAt: now };
}

export function leaveProject(p: Project, by: string, now: number): Project {
  const me = pid(by);
  if (me === p.owner)
    throw new RuleError(409, "The owner cannot leave; delete the project instead.");
  return {
    ...p,
    invited: p.invited.filter((m) => m !== me),
    members: p.members.filter((m) => m !== me),
    updatedAt: now,
  };
}

export function likeProject(p: Project, by: string, like: boolean): Project {
  const me = pid(by);
  if (!p.published) throw new RuleError(409, "Only published projects can be liked.");
  if (me === p.owner || p.members.includes(me))
    throw new RuleError(409, "You cannot like your own project.");
  const has = p.likes.includes(me);
  if (like === has) return p;
  return { ...p, likes: like ? [...p.likes, me] : p.likes.filter((x) => x !== me) };
}

export function mayDelete(p: Project, by: string) {
  if (p.owner !== pid(by)) throw new RuleError(403, "Only the project's owner can delete it.");
}

/** Record (or refresh) a submission of the project to an event. */
export function linkSubmission(p: Project, sub: ProjectSubmission): Project {
  const rest = p.submissions.filter((s) => s.eventId !== sub.eventId);
  return { ...p, submissions: [sub, ...rest] };
}

export function unlinkSubmission(p: Project, eventId: string): Project {
  return { ...p, submissions: p.submissions.filter((s) => s.eventId !== eventId) };
}

/** Whether `by` may submit this project (owner or accepted teammate). */
export function maySubmit(p: Project, by: string) {
  if (!canEdit(p, by)) throw new RuleError(403, "You can only submit projects you are on.");
}

export function projectSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "project"
  );
}

export function newProjectId(title: string): string {
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)))
    .map((b) => b.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 6);
  const id = `p-${projectSlug(title)}-${rand}`;
  if (!PROJECT_ID.test(id)) throw new RuleError(500, "Could not make a project id.");
  return id;
}

// --- comments ------------------------------------------------------------------------

export const COMMENTS_MAX = 1000;
export const COMMENT_ID = /^c-[a-z0-9]{8,24}$/;

export const commentInputSchema = z.object({
  body: z.string().trim().min(1, "Write a comment").max(2000, "Keep it under 2,000 characters"),
  /** Replying to a comment (one level of replies). */
  parentId: z.string().regex(COMMENT_ID).optional(),
});
export type CommentInput = z.output<typeof commentInputSchema>;

export interface ProjectComment {
  id: string;
  by: string;
  body: string;
  at: number;
  parentId?: string;
  /** Removed by its author or the project's owner while it had replies: the
   *  replies stay, the text goes. */
  deleted?: boolean;
}

export function addComment(
  comments: ProjectComment[],
  p: Project,
  by: string,
  input: CommentInput,
  id: string,
  now: number,
): ProjectComment[] {
  if (!p.published) throw new RuleError(409, "Comments open once the project is published.");
  if (comments.length >= COMMENTS_MAX)
    throw new RuleError(409, "This project has reached its comment limit.");
  if (input.parentId) {
    const parent = comments.find((c) => c.id === input.parentId);
    if (!parent || parent.deleted) throw new RuleError(404, "That comment is gone.");
    if (parent.parentId) throw new RuleError(400, "Reply to the first comment in the thread.");
  }
  return [
    ...comments,
    {
      id,
      by: pid(by),
      body: input.body,
      at: now,
      ...(input.parentId ? { parentId: input.parentId } : {}),
    },
  ];
}

/** The author, or the project's owner (moderation), removes a comment. One
 *  with replies keeps its place, emptied; one without goes. */
export function deleteComment(
  comments: ProjectComment[],
  p: Project,
  by: string,
  commentId: string,
): ProjectComment[] {
  const me = pid(by);
  const c = comments.find((x) => x.id === commentId);
  if (!c || c.deleted) throw new RuleError(404, "No such comment.");
  if (c.by !== me && p.owner !== me)
    throw new RuleError(403, "Only its author or the project's owner can remove a comment.");
  const hasReplies = comments.some((x) => x.parentId === c.id);
  const next = hasReplies
    ? comments.map((x) => (x.id === c.id ? { ...x, body: "", deleted: true } : x))
    : comments.filter((x) => x.id !== c.id);
  // A reply's removal can leave an emptied parent with nothing under it.
  return next.filter((x) => !(x.deleted && !next.some((y) => y.parentId === x.id)));
}

export function newCommentId(): string {
  return `c-${Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((b) => b.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 14)}`;
}

// --- uploaded images ------------------------------------------------------------------

/** Images uploaded to DevStation are served from here (api/project-images). */
export const UPLOADED_IMAGE = /^\/api\/project-images\?id=img-[a-z0-9]{16,40}$/;
export const IMAGE_MAX_BYTES = 3 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

/** The addresses of images uploaded to DevStation that a text (a project's
 *  Markdown description) shows. */
export function uploadedImagesIn(text: string): string[] {
  const found = text.match(/\/api\/project-images\?id=img-[a-z0-9]{16,40}(?![a-z0-9])/g) ?? [];
  return [...new Set(found)];
}

/** Every uploaded image a project uses: its logo, its screenshots and those
 *  in its description. */
export function projectImageUrls(
  p: Pick<ProjectInput, "images" | "description"> & { logo?: string },
): string[] {
  return [
    ...new Set([
      ...(p.logo && UPLOADED_IMAGE.test(p.logo) ? [p.logo] : []),
      ...p.images.filter((u) => UPLOADED_IMAGE.test(u)),
      ...uploadedImagesIn(p.description),
    ]),
  ];
}

/** Why a file cannot be uploaded as an image, or null: the checks the server
 *  makes that the browser can make first (the server also reads the bytes). */
export function imageFileProblem(file: {
  name: string;
  type: string;
  size: number;
}): string | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type))
    return `${file.name} is not a PNG, JPEG, WebP or GIF image.`;
  if (file.size > IMAGE_MAX_BYTES) return `${file.name} is over 3 MB.`;
  if (file.size === 0) return `${file.name} is empty.`;
  return null;
}

/** What an image really is, from its first bytes (never from the name or the
 *  type the browser claims). SVG and anything else is refused. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const b = (i: number) => bytes[i];
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 8 && b(0) === 0x89 && ascii(1, 4) === "PNG" && b(4) === 0x0d && b(5) === 0x0a)
    return "image/png";
  if (bytes.length >= 3 && b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a"))
    return "image/gif";
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}
