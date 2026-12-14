const assert = require("node:assert/strict");
const test = require("node:test");
const { prepareProof, proofExtension } = require("../node_modules/.cache/thirty-days-tests/proof.js");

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
