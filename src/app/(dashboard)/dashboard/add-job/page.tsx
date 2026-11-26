import { PageHeader } from "@/components/layout/PageHeader";
import { ManualJobEntryForm } from "@/components/dashboard/ManualJobEntryForm";

export default function ManualJobEntryPage() {
  return (
    <>
      <PageHeader
        title="Add a job manually"
        description="Paste a role's title, company, link, and description. We never open the link; it only identifies the posting."
      />
      <ManualJobEntryForm />
    </>
  );
}
