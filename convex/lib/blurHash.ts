/** BlurHash (blurha.sh) of an RGB image: a few characters the apps draw before any photo arrives. */

const DIGITS =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";
const COMPONENTS = 4;

type Color = [red: number, green: number, blue: number];

const base83 = (value: number, length: number) =>
  Array.from(
    { length },
    (_, index) => DIGITS[Math.floor(value / 83 ** (length - 1 - index)) % 83]
  ).join("");

const toLinear = (byte: number) => {
  const value = byte / 255;
  return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

const toByte = (linear: number) => {
  const value = Math.min(1, Math.max(0, linear));
  const encoded = value <= 0.003_130_8 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  return Math.trunc(encoded * 255 + 0.5);
};

const quantised = (value: number, largest: number) => {
  const scaled = value / largest;
  const root = Math.sign(scaled) * Math.sqrt(Math.abs(scaled));
  return Math.min(18, Math.max(0, Math.floor(root * 9 + 9.5)));
};

function component(pixels: Uint8Array, width: number, height: number, i: number, j: number): Color {
  const sum: Color = [0, 0, 0];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const basis = Math.cos((Math.PI * i * x) / width) * Math.cos((Math.PI * j * y) / height);
      const at = (y * width + x) * 3;
      sum[0] += basis * toLinear(pixels[at]);
      sum[1] += basis * toLinear(pixels[at + 1]);
      sum[2] += basis * toLinear(pixels[at + 2]);
    }
  }
  const scale = (i === 0 && j === 0 ? 1 : 2) / (width * height);
  return [sum[0] * scale, sum[1] * scale, sum[2] * scale];
}

/** `pixels` are RGB bytes, row by row. Give it a small image: the cost is per pixel. */
export function blurHash(pixels: Uint8Array, width: number, height: number) {
  const colors = Array.from({ length: COMPONENTS * COMPONENTS }, (_, index) =>
    component(pixels, width, height, index % COMPONENTS, Math.floor(index / COMPONENTS))
  );
  const [average, ...details] = colors;
  const strongest = Math.max(...details.flat().map(Math.abs));
  const largest = Math.min(82, Math.max(0, Math.floor(strongest * 166 - 0.5)));
  const [red, green, blue] = average.map(toByte);
  return [
    base83(COMPONENTS - 1 + (COMPONENTS - 1) * 9, 1),
    base83(largest, 1),
    base83(red * 65_536 + green * 256 + blue, 4),
    ...details.map((color) => {
      const [r, g, b] = color.map((value) => quantised(value, (largest + 1) / 166));
      return base83(r * 361 + g * 19 + b, 2);
    }),
  ].join("");
}
