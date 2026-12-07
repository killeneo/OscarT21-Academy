"use client";

import { createContext } from "react";

/**
 * Set by the specialist questionnaire before its profile exists: called before a document upload, it saves the
 * questionnaire as a draft (documents belong to a profile) and resolves to whether the upload may go on.
 */
export const UploadPrepareContext = createContext<(() => Promise<boolean>) | null>(null);
