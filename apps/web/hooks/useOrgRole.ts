"use client";

import { useEffect, useState } from "react";

export type OrgRole = "OWNER" | "DEVELOPER" | "VIEWER";

export function useOrgRole() {
  const [role, setRole] = useState<OrgRole>("OWNER");
  const [orgId, setOrgId] = useState<string>("");

  useEffect(() => {
    const sync = () => {
      const savedRole = (localStorage.getItem("semay_org_role") || "OWNER").toUpperCase();
      if (savedRole === "OWNER" || savedRole === "DEVELOPER" || savedRole === "VIEWER") {
        setRole(savedRole);
      } else {
        setRole("OWNER");
      }
      setOrgId(localStorage.getItem("semay_org_id") || "");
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
    role,
    orgId,
    isOwner: role === "OWNER",
    isViewer: role === "VIEWER",
    canMutate: role === "OWNER" || role === "DEVELOPER",
  };
}
