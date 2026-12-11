/**
 * Does this person use Claude (spec 069 B)? True once their Claude has
 * used the connector (the Getting started "claude" tick, from
 * claude_seen_at) or they saved a Claude Project link. Words that name
 * Claude ("Things you've told Claude") are for them; everyone else reads
 * neutral words ("your AI", or the feature's own name).
 */
import { useOnboarding } from "@/hooks/useOnboarding";
import { useProfile } from "@/hooks/useProfile";

export function useUsesClaude(): boolean {
  const { data: onboarding } = useOnboarding();
  const { data: profile } = useProfile();
  const seen = onboarding?.items?.some((i) => i.key === "claude" && i.done) ?? false;
  return seen || !!onboarding?.ai_connected || !!profile?.claude_project_url;
}
