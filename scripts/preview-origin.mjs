const branch = process.env.WORKERS_CI_BRANCH;
if (!branch) {
  console.error("WORKERS_CI_BRANCH is required to determine the Worker Preview origin.");
  process.exit(1);
}

const slug = branch.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const label = `${slug}-pantry-plan`;
if (!slug || label.length > 63) {
  console.error(`Branch "${branch}" cannot be used as a workers.dev Preview hostname.`);
  process.exit(1);
}

console.log(`https://${label}.jamesqquick.workers.dev`);
