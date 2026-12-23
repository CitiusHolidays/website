import { lateCode } from "@/lib/portal/lateCode";

/** What saving a form needs: its checks, its commands and its uploads. Loads after the page, before a form is saved. */
export const modalSubmission = lateCode(async () => {
  const [adapter, executor, uploads, validation] = await Promise.all([
    import("@/lib/portal/modalCommandAdapter"),
    import("@/lib/portal/modalCommandExecutor"),
    import("@/lib/portal/fileUploads"),
    import("@/lib/portal/formValidation"),
  ]);
  return {
    createProductionModalCommandAdapter: adapter.createProductionModalCommandAdapter,
    executeModalCommand: executor.executeModalCommand,
    isPortalValidationError: validation.isPortalValidationError,
    uploadExpenseProofFiles: uploads.uploadExpenseProofFiles,
    uploadQueryFiles: uploads.uploadQueryFiles,
    validateModalForm: validation.validateModalForm,
  };
});
