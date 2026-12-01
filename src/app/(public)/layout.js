import AppChrome from "@/components/layout/AppChrome";

/**
 * Public pages run without the Convex client. The header loads it only for a signed-in visitor (to
 * decide whether to show the Staff Workspace link), and the photo booth wraps itself.
 */
export default function PublicLayout({ children }) {
  return (
    <div className="public-site">
      <AppChrome>{children}</AppChrome>
    </div>
  );
}
