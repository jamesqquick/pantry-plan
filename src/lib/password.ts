import { scrypt } from "@noble/hashes/scrypt.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";

// Keep password hashing within the Workers CPU budget.
const scryptParams = { N: 2 ** 10, r: 8, p: 1, dkLen: 32 };

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${bytesToHex(salt)}:${bytesToHex(scrypt(password, salt, scryptParams))}`;
}

export async function verifyPassword({
  password,
  hash: stored,
}: {
  password: string;
  hash: string;
}): Promise<boolean> {
  try {
    const [saltHex, hashHex] = stored.split(":");
    if (!saltHex || !hashHex) return false;
    const expected = hexToBytes(hashHex);
    const actual = scrypt(password, hexToBytes(saltHex), scryptParams);
    if (actual.length !== expected.length) return false;
    let difference = 0;
    for (let i = 0; i < actual.length; i++) {
      difference |= (actual[i] ?? 0) ^ (expected[i] ?? 0);
    }
    return difference === 0;
  } catch {
    return false;
  }
}
