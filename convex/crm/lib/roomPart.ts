/**
 * People whose room is written in one transaction. Each takes about five index reads, and Convex
 * allows 4,096. A larger change is saved in parts, each of whole rooms, one after another. An object,
 * so that a test can make the parts small; nothing else changes it.
 */
export const roomPart = { people: 300 };
