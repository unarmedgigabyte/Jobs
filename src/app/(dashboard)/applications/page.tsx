import { PageHeader } from "@/components/layout/PageHeader";
import { ApplicationCrmBoard } from "@/components/crm/ApplicationCrmBoard";

export default function ApplicationsPage() {
  return (
    <>
      <PageHeader
        title="Application CRM"
        description="Local-first pipeline tracker with automated 7-day follow-up reminders and 1-click recruiter outreach."
      />
      <ApplicationCrmBoard />
    </>
  );
}

