"use client";

import { useEffect, useState } from "react";

export type OrgRole = "OWNER" | "DEVELOPER" | "VIEWER";

export function useOrgRole() {
  const [role, setRole] = useState<OrgRole | null>(null);
  const [orgId, setOrgId] = useState<string>("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const sync = () => {
      const savedRole = (localStorage.getItem("semay_org_role") || "").toUpperCase();
      if (savedRole === "OWNER" || savedRole === "DEVELOPER" || savedRole === "VIEWER") {
        setRole(savedRole);
      } else {
        setRole(null);
      }
      setOrgId(localStorage.getItem("semay_org_id") || "");
      setLoaded(true);
    };

    sync();
    window.addEventListener("storage", sync);
    window.addEventListener("semay-org-change", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("semay-org-change", sync);
    };
  }, []);

  return {
    role: role ?? "VIEWER",
    orgId,
    loaded,
    isOwner: role === "OWNER",
    isViewer: role === "VIEWER",
    canMutate: role === "OWNER" || role === "DEVELOPER",
  };
}
