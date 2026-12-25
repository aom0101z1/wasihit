#!/usr/bin/env node
import { main } from '../src/cli.mjs';

let code;
try {
  code = main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`wasihit: unexpected error: ${err && err.stack ? err.stack : err}\n`);
  code = 2;
}
process.exitCode = code;
