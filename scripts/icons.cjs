// Renders the app icons from one SVG mark (blue tile with a rising edge line), same family as NEXGEN's.
const sharp = require(process.argv[2] || "sharp");
const fs = require("node:fs");
fs.mkdirSync("public/icons", { recursive: true });
const mark = (pad, bg = "#ffffff") => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${pad ? 0 : 112}" fill="${bg}"/>
  <g transform="translate(256 256) scale(${pad ? 0.62 : 0.8})">
    <rect x="-170" y="-170" width="340" height="340" rx="70" fill="#2f5bea"/>
    <path d="M -110 70 L -40 0 L 10 40 L 110 -70" fill="none" stroke="#ffffff" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M 50 -76 L 116 -76 L 116 -10" fill="none" stroke="#9db4ff" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;
(async () => {
  fs.writeFileSync("public/icons/icon.svg", mark(false));
  await sharp(Buffer.from(mark(false))).resize(192, 192).png().toFile("public/icons/icon-192.png");
  await sharp(Buffer.from(mark(false))).resize(512, 512).png().toFile("public/icons/icon-512.png");
  await sharp(Buffer.from(mark(true))).resize(512, 512).png().toFile("public/icons/maskable-512.png");
  await sharp(Buffer.from(mark(true))).resize(180, 180).png().toFile("public/icons/apple-touch-icon.png");
  await sharp(Buffer.from(mark(false))).resize(48, 48).png().toFile("public/icons/favicon-48.png");
  console.log("icons written");
})();
