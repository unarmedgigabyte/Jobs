import { PageHeader } from "@/components/layout/PageHeader";
import { ManualJobEntryForm } from "@/components/dashboard/ManualJobEntryForm";

export default function ManualJobEntryPage() {
  return (
    <>
      <PageHeader
        title="Add External Job"
        description="Paste a public or ATS Job Posting URL to auto-extract and save it privately to your External Jobs."
      />
      <ManualJobEntryForm mode="page" />
    </>
  );
}
