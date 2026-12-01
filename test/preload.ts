import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// See bunfig.toml: a fresh records folder for this run.
process.env.DEVSTATION_RECORDS_DIR ??= mkdtempSync(join(tmpdir(), "devstation-records-"));
