import { logout } from "@/lib/auth-client";

export async function portalSignOut() {
  await logout();
  window.location.href = "/";
}
