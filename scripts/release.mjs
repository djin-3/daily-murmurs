// Copies the three files Obsidian installs into release/ and zips them as release/daily-murmurs.zip,
// with the files at the top of the zip.
import { cpSync, mkdirSync, rmSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";

const files = ["main.js", "manifest.json", "styles.css"];
rmSync("release", { recursive: true, force: true });
mkdirSync("release", { recursive: true });
for (const name of files) cpSync(name, `release/${name}`);
console.log(`main.js: ${statSync("main.js").size} bytes`);
// python3 zipfile: available where the zip CLI is not.
execFileSync("python3", ["-m", "zipfile", "-c", "daily-murmurs.zip", ...files], { cwd: "release", stdio: "inherit" });
