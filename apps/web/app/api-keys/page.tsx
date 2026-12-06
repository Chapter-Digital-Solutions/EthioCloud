"use client";

import { useEffect } from "react";

export default function ApiKeysRedirectPage() {
  useEffect(() => {
    window.location.replace("/settings?tab=api-keys");
  }, []);

  return null;
}
