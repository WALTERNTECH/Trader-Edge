// Local dev: PGlite database in .local/pglite, Next dev server on :5350.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const next = path.join(root, "node_modules", "next", "dist", "bin", "next");
const p = spawn(process.execPath, [next, "dev", "-p", process.env.PORT || "5350"], { cwd: root, stdio: "inherit", env: { ...process.env, DATABASE_URL: "" } });
p.on("exit", (c) => process.exit(c ?? 0));
