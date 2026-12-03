import { redirect } from "next/navigation";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import { resolveAccountProviderInfo } from "@/lib/account-settings";
import { listExtensionTokensForSession } from "@/lib/extension-tokens-handler";
import { SettingsWorkspace } from "@/components/settings/SettingsWorkspace";

export default async function SettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await getRequestAuthUser(supabase);

  if (!user) {
    redirect("/login?next=%2Fsettings");
  }

  const account = resolveAccountProviderInfo(user as never);
  const extensionTokens =
    (await listExtensionTokensForSession().catch(() => null)) ?? [];

  return (
    <SettingsWorkspace
      account={account}
      initialExtensionTokens={extensionTokens}
    />
  );
}
