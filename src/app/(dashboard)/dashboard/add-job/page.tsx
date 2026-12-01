import { PageHeader } from "@/components/layout/PageHeader";
import { ManualJobEntryForm } from "@/components/dashboard/ManualJobEntryForm";

export default function ManualJobEntryPage() {
  return (
    <>
      <PageHeader
        title="Add Manual Job Entry"
        description="Paste a Job Posting link to auto-extract details from official public ATS APIs or structured metadata, or enter the role details directly."
      />
      <ManualJobEntryForm mode="page" />
    </>
  );
}
