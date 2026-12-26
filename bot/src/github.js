/**
 * Writes to the site's repository: every admin or bot change is one commit on main, and the existing
 * GitHub Action rebuilds the site. A fine-grained token limited to this one repository, contents:write.
 *
 * commit() reads the files it changes at the very head it builds on, and when main moved meanwhile
 * (the update of the ref is refused) it starts again from the new head: two quick edits never overwrite
 * each other.
 */
import { UserError, base64ToUtf8, formatJson } from "./util.js";
import { stockEvent } from "./subs.js";

const BOOKS = "content/books.json";

const REPO_RE = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const PATH_RE = /^[\w./-]{1,200}$/;

export const githubReady = (env) => !!env.GITHUB_TOKEN && REPO_RE.test(env.GITHUB_REPO || "");
const branch = (env) => env.GITHUB_BRANCH || "main";
const api = (env) => String(env.GITHUB_API || "https://api.github.com").replace(/\/+$/, "");

async function gh(env, path, init = {}) {
  const res = await fetch(`${api(env)}/repos/${env.GITHUB_REPO}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "khasbook-bot",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.body && { "Content-Type": "application/json" }),
    },
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { ok: res.ok, status: res.status, data };
}

async function must(p, what) {
  const r = await p;
  if (!r.ok) throw new Error(`GitHub ${what}: HTTP ${r.status} ${r.data?.message ?? ""}`.trim());
  return r.data;
}

/** A JSON file of the repository at ref (a branch or a commit sha). */
export async function readJson(env, path, ref = branch(env)) {
  if (!PATH_RE.test(path)) throw new Error("bad path");
  const d = await must(gh(env, `/contents/${path}?ref=${encodeURIComponent(ref)}`), `read ${path}`);
  if (typeof d?.content !== "string") throw new Error(`GitHub read ${path}: no content`);
  return JSON.parse(base64ToUtf8(d.content));
}

/**
 * One commit. build(read) gets a reader for JSON files at the head being built on and returns
 * { files, result } (or null for "nothing to change"). files: { path, json } | { path, text } | { path, base64 } | { path, remove: true }.
 * A UserError thrown by build is passed through as { ok: false, error } without a commit.
 */
export async function commit(env, message, build, tries = 4) {
  if (!githubReady(env)) return { ok: false, error: "GitHub не подключён" };
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const ref = await must(gh(env, `/git/ref/heads/${branch(env)}`), "ref");
      const head = ref.object.sha;
      const was = new Map(); // what the build read, before it changed anything: books.json for stockEvent
      const built = await build(async (path) => {
        const d = await readJson(env, path, head);
        if (!was.has(path)) was.set(path, JSON.stringify(d));
        return d;
      });
      if (!built) return { ok: true, skipped: true };
      const { files, result } = built;
      for (const f of files) if (!PATH_RE.test(f.path) || f.path.includes("..")) throw new Error(`bad path ${f.path}`);

      const headCommit = await must(gh(env, `/git/commits/${head}`), "commit");
      let todo = files;
      if (files.some((f) => f.remove)) {
        // removing a path that is not there makes GitHub refuse the whole tree: keep only existing ones
        const all = await must(gh(env, `/git/trees/${headCommit.tree.sha}?recursive=1`), "tree list");
        const have = new Set((all.tree ?? []).map((e) => e.path));
        todo = files.filter((f) => !f.remove || have.has(f.path));
      }
      const tree = [];
      for (const f of todo) {
        const entry = { path: f.path, mode: "100644", type: "blob" };
        if (f.remove) tree.push({ ...entry, sha: null });
        else if (f.base64 != null) {
          const blob = await must(gh(env, "/git/blobs", { method: "POST", body: JSON.stringify({ content: f.base64, encoding: "base64" }) }), "blob");
          tree.push({ ...entry, sha: blob.sha });
        } else tree.push({ ...entry, content: f.json !== undefined ? formatJson(f.json) + "\n" : f.text });
      }
      const newTree = await must(gh(env, "/git/trees", { method: "POST", body: JSON.stringify({ base_tree: headCommit.tree.sha, tree }) }), "tree");
      const c = await must(gh(env, "/git/commits", { method: "POST", body: JSON.stringify({ message, tree: newTree.sha, parents: [head] }) }), "new commit");
      const upd = await gh(env, `/git/refs/heads/${branch(env)}`, { method: "PATCH", body: JSON.stringify({ sha: c.sha, force: false }) });
      if (upd.ok) {
        await trackDeploy(env, c.sha, message);
        await booksChanged(env, files, was, head);
        return { ok: true, sha: c.sha, result };
      }
      if (upd.status === 422 || upd.status === 409) continue; // main moved: build again on the new head
      throw new Error(`GitHub update ref: HTTP ${upd.status}`);
    } catch (e) {
      if (e instanceof UserError) return { ok: false, error: e.message };
      if (attempt === tries - 1) return { ok: false, error: String(e?.message || e).slice(0, 300) };
    }
  }
  return { ok: false, error: "GitHub: не удалось сохранить, попробуйте ещё раз" };
}

/** A commit wrote books.json: tell the subscriptions the exact stock before and after it (see subs.js). */
async function booksChanged(env, files, was, head) {
  const f = files.find((x) => x.path === BOOKS && x.json !== undefined);
  if (!f) return;
  try {
    const before = was.has(BOOKS) ? JSON.parse(was.get(BOOKS)) : await readJson(env, BOOKS, head);
    await stockEvent(env, before, f.json);
  } catch (e) { console.error("stock event", e?.stack || e); }
}

/**
 * Remember our commits until the site is rebuilt with them: the cron compares stock.json → build
 * (the commit the site was built from) and tells the owner «Сайт обновлён».
 */
async function trackDeploy(env, sha, message) {
  if (!env.SUBS) return;
  let list = [];
  try { list = JSON.parse((await env.SUBS.get("deploy")) || "[]"); } catch { /* reset */ }
  if (!Array.isArray(list)) list = [];
  list.push({ sha, message: String(message).slice(0, 120), t: Date.now() });
  await env.SUBS.put("deploy", JSON.stringify(list.slice(-8)));
}

/** Change one JSON file: mutate(data) edits it in place and may return a result; returning false means no change. */
export function updateJson(env, path, message, mutate) {
  return commit(env, message, async (read) => {
    const data = await read(path);
    const result = await mutate(data);
    if (result === false) return null;
    return { files: [{ path, json: data }], result };
  });
}
