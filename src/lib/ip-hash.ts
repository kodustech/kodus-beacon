import { createHash } from "node:crypto";

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function createDailySalt(saltSecret: string, utcDateString: string): string {
  return sha256(`${saltSecret}${utcDateString}`);
}

export function hashSourceIp(ip: string, saltSecret: string, utcDateString: string): string {
  return sha256(`${ip}${createDailySalt(saltSecret, utcDateString)}`);
}
