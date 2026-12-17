export const MAX_BODY = 5 * 1024 * 1024;

export function isLocalHost(host, port) {
  const h = String(host ?? "").toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
}

const tooLarge = () => Object.assign(new Error("Request body too large"), { status: 413 });

export async function readBody(req, max = MAX_BODY) {
  if (Number(req.headers?.["content-length"]) > max) throw tooLarge();
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}
