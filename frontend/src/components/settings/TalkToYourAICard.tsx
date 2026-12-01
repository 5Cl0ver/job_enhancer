/**
 * "Talk to your AI" (spec 048 B): a short how-to in Settings. The Ask bar
 * works with no AI; connect Claude (the card below) to just talk; anything
 * that applies, marks a job applied or changes your facts waits for your OK
 * here first.
 */
import { MessageSquare, ShieldCheck } from "lucide-react";
import { ConfirmTray } from "@/components/ask/ConfirmTray";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function TalkToYourAICard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Talk to your AI</CardTitle>
        <CardDescription>
          No AI needed: the Ask bar already runs your bots, starts Apply for me and builds your
          résumé. Connect an AI if you'd like to just talk.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="flex gap-2">
          <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
          <span>
            Connect Claude with the steps below, then try “What needs me?” or “Apply to the Acme
            job for me”. It uses the same buttons you do.
          </span>
        </p>
        <p className="flex gap-2">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
          <span>
            Anything that matters — marking a job applied, changing your facts — waits for your OK
            under <b>Waiting for your OK</b> (top of the app, or Ask on a phone). Your AI can never
            press Submit for you.
          </span>
        </p>
        <ConfirmTray quiet />
      </CardContent>
    </Card>
  );
}
