"use client";

import { useEffect } from "react";

export default function TeamsRedirectPage() {
  useEffect(() => {
    window.location.replace("/settings?tab=team");
  }, []);

  return null;
}
