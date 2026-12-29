"use client";

import { useRef, useState } from "react";
import { useDialogPresence } from "@/components/portal/dialogPresence";
import { PortalDialogOpenings } from "@/components/portal/PortalDialogPresence";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useFormStillOpen } from "@/components/portal/useFormStillOpen";
import { inferPassportMimeType } from "../portalOperationsHelpers";
import type { PassportDocumentsViewProps, PortalPassportTravellerRow } from "../portalViewTypes";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { PassportUploadModal } from "./PassportUploadModal";

const EMPTY_PASSPORT_FORM = { dateOfBirth: "", expiryDate: "", nationality: "", number: "" };
const WINDOW = "passportUpload";
const MAX_PASSPORT_FILE_BYTES = 15 * 1024 * 1024;

type PassportUploadCalls = Pick<
  PassportDocumentsViewProps,
  "encryptAndStorePassport" | "generateUploadUrl"
>;

interface PassportScanUpload extends PassportUploadCalls {
  file: File;
  form: typeof EMPTY_PASSPORT_FORM;
  mimeType: string;
  travellerId: string;
}

/** Sends the file, then stores it encrypted. Returns what went wrong, or null. */
async function sendScan({
  encryptAndStorePassport,
  file,
  form,
  generateUploadUrl,
  mimeType,
  travellerId,
}: PassportScanUpload): Promise<string | null> {
  try {
    const uploadUrl = await generateUploadUrl({ travellerId });
    const uploadRes = await fetch(uploadUrl, {
      body: file,
      headers: { "Content-Type": mimeType },
      method: "POST",
    });
    if (!uploadRes.ok) {
      return "Unable to upload this file. Try again.";
    }
    const { storageId } = await uploadRes.json();
    await encryptAndStorePassport({
      dateOfBirth: form.dateOfBirth || undefined,
      expiryDate: form.expiryDate || undefined,
      fileName: file.name,
      fileSize: file.size,
      mimeType,
      nationality: form.nationality || undefined,
      number: form.number || undefined,
      tempStorageId: storageId,
      travellerId,
    });
    return null;
  } catch (err) {
    console.error(err);
    return formatConvexError(err, "Unable to upload the passport. Try again.");
  }
}

interface PassportUploadProps extends PassportUploadCalls {
  onClose: () => void;
  traveller: PortalPassportTravellerRow | null;
}

/** Uploads one traveller's passport scan. Open while `traveller` is set. */
export function PassportUpload(props: PassportUploadProps) {
  return (
    <PortalDialogOpenings openKey={props.traveller ? String(props.traveller.id) : null}>
      <PassportUploadForm {...props} />
    </PortalDialogOpenings>
  );
}

function PassportUploadForm({
  encryptAndStorePassport,
  generateUploadUrl,
  onClose,
  traveller,
}: PassportUploadProps) {
  const toast = usePortalToast();
  const [isUploading, setIsUploading] = useState(false);
  const [passportForm, setPassportForm] = useState(EMPTY_PASSPORT_FORM);
  const [uploadError, setUploadError] = useState("");
  const { leaving } = useDialogPresence();
  const isWindowShown = useFormStillOpen(leaving ? null : WINDOW);
  /** This window was closed while its scan was on its way. The next one is not its to close. */
  const closedRef = useRef(false);

  const close = () => {
    closedRef.current = true;
    setPassportForm(EMPTY_PASSPORT_FORM);
    setUploadError("");
    onClose();
  };

  const handleUpload = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!traveller) {
      return;
    }
    const candidate = document.getElementById("passport-file-input");
    const fileInput = candidate instanceof HTMLInputElement ? candidate : null;
    const file = fileInput?.files?.[0];
    if (!file) {
      setUploadError("Choose a passport scan.");
      return;
    }
    if (file.size > MAX_PASSPORT_FILE_BYTES) {
      setUploadError("Passport scans must be 15 MB or smaller.");
      return;
    }
    const mimeType = inferPassportMimeType(file);
    if (!mimeType) {
      setUploadError("Passport scans must be PDF, JPEG, PNG, or WebP files.");
      return;
    }

    setUploadError("");
    setIsUploading(true);
    const upload = async () => {
      const failure = await sendScan({
        encryptAndStorePassport,
        file,
        form: passportForm,
        generateUploadUrl,
        mimeType,
        travellerId: String(traveller.id),
      });
      setIsUploading(false);
      if (failure) {
        setUploadError(failure);
        if (!isWindowShown(WINDOW)) {
          toast.error(`${traveller.fullName}: ${failure}`);
        }
        return;
      }
      if (!closedRef.current) {
        close();
      }
      toast.success("Passport scan uploaded and encrypted successfully.");
    };
    upload();
  };

  return (
    <PassportUploadModal
      isUploading={isUploading}
      onClose={close}
      onSubmit={handleUpload}
      passportForm={passportForm}
      setPassportForm={setPassportForm}
      uploadError={uploadError}
      uploadTraveller={traveller}
    />
  );
}
