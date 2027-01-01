/* Prints the URL of the Vercel Preview built for a commit: `node scripts/vercel-preview-url.mjs <sha> <owner/repo>`. */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** The newest successful `Preview` deployment's URL, or null. `statusesOf(id)` lists that deployment's statuses, newest first. */
export function previewUrlFrom(deployments, statusesOf) {
  for (const deployment of deployments) {
    if (deployment.environment !== "Preview") continue;
    const latest = statusesOf(deployment.id)[0];
    if (latest?.state === "success" && latest.environment_url) return latest.environment_url.replace(/\/$/, "");
  }
  return null;
}

const gh = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8" }));

async function main() {
  const [sha, repo] = process.argv.slice(2);
  if (!/^[0-9a-f]{40}$/.test(sha ?? "") || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) {
    console.error("usage: vercel-preview-url.mjs <40-char sha> <owner/repo>");
    process.exit(2);
  }
  const deadline = Date.now() + 10 * 60_000;
  do {
    const url = previewUrlFrom(gh(`repos/${repo}/deployments?sha=${sha}&per_page=10`), (id) => gh(`repos/${repo}/deployments/${id}/statuses`));
    if (url) return console.log(url);
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  } while (Date.now() < deadline);
  console.error(`no successful Preview deployment for ${sha} within 10 minutes`);
  process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
