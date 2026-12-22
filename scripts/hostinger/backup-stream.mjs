// Private CLI only. The caller extracts the temporary archive only after authentication.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, open, appendFile, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
const [mode, file, target] = process.argv.slice(2);
const secret = (await readFile(process.env.IHE_BACKUP_KEY_FILE, "utf8")).trim();
if (!/^[0-9a-f]{64}$/i.test(secret)) throw Error("Provide a private 32-byte random key in hex");
const key = Buffer.from(secret, "hex");
if (mode === "seal") {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  await writeFile(file, iv, { flag: "wx", mode: 0o600 });
  await pipeline(process.stdin, cipher, createWriteStream(file, { flags: "a" }));
  await appendFile(file, cipher.getAuthTag());
} else if (mode === "open") {
  const f = await open(file, "r");
  const size = (await f.stat()).size;
  if (size <= 28) throw Error("Incomplete archive");
  const iv = Buffer.alloc(12),
    tag = Buffer.alloc(16);
  await f.read(iv, 0, 12, 0);
  await f.read(tag, 0, 16, size - 16);
  await f.close();
  const cipher = createDecipheriv("aes-256-gcm", key, iv);
  cipher.setAuthTag(tag);
  await pipeline(
    createReadStream(file, { start: 12, end: size - 17 }),
    cipher,
    createWriteStream(target, { flags: "wx", mode: 0o600 }),
  );
} else throw Error("Unknown operation");
