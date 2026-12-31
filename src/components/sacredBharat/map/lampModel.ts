/** Reads the clay lamp out of its .glb file. Only what that one file uses is supported. */

interface GlbAccessor {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: "SCALAR" | "VEC2" | "VEC3";
}

interface GlbDocument {
  accessors: GlbAccessor[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
  meshes: {
    primitives: {
      attributes: { NORMAL: number; POSITION: number; TEXCOORD_0: number };
      indices: number;
    }[];
  }[];
}

const HEADER_BYTES = 20;
const CHUNK_HEADER_BYTES = 8;
const JSON_LENGTH_AT = 12;
const PARTS = { SCALAR: 1, VEC2: 2, VEC3: 3 } as const;
const FLOAT = 5126;
const UNSIGNED_INT = 5125;
const FLOAT_BYTES = 4;

export interface LampModel {
  indices: Uint16Array;
  normals: Float32Array;
  positions: Float32Array;
  uvs: Float32Array;
}

export function readLampModel(file: ArrayBuffer): LampModel {
  const jsonLength = new DataView(file).getUint32(JSON_LENGTH_AT, true);
  // SAFETY: the file is ours and ships with this code.
  const document = JSON.parse(
    new TextDecoder().decode(new Uint8Array(file, HEADER_BYTES, jsonLength))
  ) as GlbDocument;
  const bodyAt = HEADER_BYTES + jsonLength + CHUNK_HEADER_BYTES;

  const sliceOf = (index: number, bytesPerPart: number) => {
    const accessor = document.accessors[index];
    const view = document.bufferViews[accessor.bufferView];
    const parts = PARTS[accessor.type];
    if (view.byteStride && view.byteStride !== parts * bytesPerPart) {
      throw new Error("The lamp file is packed in a way this reader does not know");
    }
    const start = bodyAt + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    return file.slice(start, start + accessor.count * parts * bytesPerPart);
  };
  const floats = (index: number) => {
    if (document.accessors[index].componentType !== FLOAT) {
      throw new Error("The lamp file holds numbers of an unexpected kind");
    }
    return new Float32Array(sliceOf(index, FLOAT_BYTES));
  };
  const corners = (index: number) =>
    document.accessors[index].componentType === UNSIGNED_INT
      ? new Uint32Array(sliceOf(index, Uint32Array.BYTES_PER_ELEMENT))
      : new Uint16Array(sliceOf(index, Uint16Array.BYTES_PER_ELEMENT));

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const { attributes, indices: cornersAt } of document.meshes[0].primitives) {
    const first = positions.length / PARTS.VEC3;
    for (const corner of corners(cornersAt)) {
      indices.push(corner + first);
    }
    positions.push(...floats(attributes.POSITION));
    normals.push(...floats(attributes.NORMAL));
    uvs.push(...floats(attributes.TEXCOORD_0));
  }
  return {
    indices: Uint16Array.from(indices),
    normals: Float32Array.from(normals),
    positions: Float32Array.from(positions),
    uvs: Float32Array.from(uvs),
  };
}
