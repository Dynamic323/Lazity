import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

/** Grab a single JPEG frame (~1s in) from a video buffer using bundled ffmpeg. */
export async function extractVideoFrame(videoBuffer, { atSeconds = 1 } = {}) {
  if (!ffmpegPath) throw new Error('ffmpeg binary not available');
  const dir = await mkdtemp(path.join(tmpdir(), 'lazity-'));
  const input = path.join(dir, 'in');
  const output = path.join(dir, 'frame.jpg');
  try {
    await writeFile(input, videoBuffer);
    await run(ffmpegPath, ['-y', '-ss', String(atSeconds), '-i', input, '-frames:v', '1', '-vf', 'scale=1024:-2', '-q:v', '3', output])
      .catch(() => run(ffmpegPath, ['-y', '-i', input, '-frames:v', '1', '-vf', 'scale=1024:-2', '-q:v', '3', output])); // very short clip fallback
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-300)}`))));
  });
}
