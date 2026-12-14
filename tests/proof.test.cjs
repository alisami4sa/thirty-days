const assert = require("node:assert/strict");
const test = require("node:test");
const { createClient } = require("@supabase/supabase-js");
const { prepareProof, proofExtension, proofPath, versionProofUrl } = require("../node_modules/.cache/thirty-days-tests/proof.js");

test("replacing a JPEG proof changes the saved URL but reuses the storage path", (t) => {
  const storage = createClient("http://127.0.0.1:1", "unused").storage.from("proofs");
  const checkin = { user_id: "ali", date: "2026-11-01", challenge_id: "gym" };
  const path = proofPath("cycle", checkin, "jpg");
  assert.equal(path, "cycle/ali/2026-11-01-gym.jpg");
  const baseUrl = storage.getPublicUrl(path).data.publicUrl;
  t.mock.method(Date, "now", () => 100, { times: 1 });
  const first = versionProofUrl(baseUrl);
  t.mock.method(Date, "now", () => 200, { times: 1 });
  const replacement = versionProofUrl(first + "&old=1");
  assert.equal(first, baseUrl + "?v=100");
  assert.equal(replacement, baseUrl + "?v=200");
});

test("photo proof accepts supported image signatures", async () => {
  for (const [name, type, bytes] of [
    ["jpg", "image/jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe0])],
    ["png", "image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ["webp", "image/webp", Buffer.from("RIFF\x08\0\0\0WEBPVP8X")],
    ["heic", "image/heic", Buffer.from("\0\0\0\x10ftypheic\0\0\0\0")],
    ["heif", "image/heif", Buffer.from("\0\0\0\x14ftypiso8\0\0\0\0mif1")],
  ]) {
    assert.equal(await proofExtension(new File([bytes], `photo.${name}`, { type })), name);
  }
});

test("photo proof rejects text or mismatched signatures despite a supported MIME type", async () => {
  await assert.rejects(prepareProof(new File(["not a photo"], "photo.png", { type: "image/png" })), /do not match/);
  await assert.rejects(prepareProof(new File([Buffer.from([0xff, 0xd8, 0xff])], "photo.png", { type: "image/png" })), /do not match/);
});

test("photo proof rejects a matching signature when the browser cannot decode the image", async () => {
  const originalImage = global.Image;
  let decodeCalls = 0;
  global.Image = class {
    async decode() {
      decodeCalls++;
      throw new Error("Image is corrupt");
    }
  };
  try {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await assert.rejects(prepareProof(new File([signature], "photo.png", { type: "image/png" })), /Could not decode/);
    assert.equal(decodeCalls, 1);
  } finally {
    if (originalImage) global.Image = originalImage;
    else delete global.Image;
  }
});
