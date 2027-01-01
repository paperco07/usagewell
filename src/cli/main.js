#!/usr/bin/env node
import { run } from './run.js';

// A closed pipe (for example `| head`) is a normal way to stop reading, not a failure.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error) => process.exit(error.code === 'EPIPE' || error.code === 'EOF' ? 0 : 1));
}

// Set exitCode instead of calling process.exit(), which can cut off piped output.
process.exitCode = await run(process.argv.slice(2));
