import { randomUUID } from 'node:crypto';

/** @returns {string} */
export function createUuid() {
  return randomUUID();
}
