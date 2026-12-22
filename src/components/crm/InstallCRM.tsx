import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
type Invite = Event & { prompt: () => Promise<unknown> };
function canInstall(event: Event): event is Invite {
  return "prompt" in event && typeof event.prompt === "function";
}
let pending: Invite | undefined;
if (typeof window !== "undefined")
  window.addEventListener("beforeinstallprompt", (e) => {
    if (canInstall(e)) {
      e.preventDefault();
      pending = e;
    }
  });
export function InstallCRM() {
  const [help, setHelp] = useState(false);
  const [installed, setInstalled] = useState(
    () =>
      typeof window !== "undefined" &&
      (window.matchMedia?.("(display-mode: standalone)").matches ||
        ("standalone" in navigator && navigator.standalone === true)),
  );
  useEffect(() => {
    function done() {
      pending = undefined;
      setInstalled(true);
    }
    window.addEventListener("appinstalled", done);
    return () => window.removeEventListener("appinstalled", done);
  }, []);
  if (installed) return null;
  return (
    <>
      <button
        className="nav-item"
        title="Install CRM"
        onClick={() => {
          if (!pending) {
            setHelp(true);
            return;
          }
          const invite = pending;
          pending = undefined;
          void invite.prompt().catch(() => setHelp(true));
        }}
      >
        <Download size={17} />
        <span className="sidebar-label">Install CRM</span>
      </button>
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Install Interior Home Expert</DialogTitle>
          </DialogHeader>
          <p className="text-sm">
            <b>iPhone or iPad</b> — Open this site in Safari. Tap Share → Add to Home Screen, then
            Add.
          </p>
          <p className="text-sm">
            <b>Android or desktop</b> — In Chrome, open the browser menu and choose Install app or
            Add to Home screen if available.
          </p>
          <p className="text-muted-foreground text-sm">
            Use a personal device. CRM records need an internet connection.
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
