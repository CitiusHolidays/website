declare module "heic-decode" {
  interface HeicImage {
    decode: () => Promise<{ data: Uint8ClampedArray; height: number; width: number }>;
    height: number;
    width: number;
  }
  const heicDecode: {
    all: (input: { buffer: Uint8Array }) => Promise<HeicImage[] & { dispose: () => void }>;
  };
  export default heicDecode;
}
