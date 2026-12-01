/**
 * Me › My AI (spec 049 F): connect your own Claude, the Claude Project link
 * shared with Job Catcher, and the sites Claude never uses. Moved here from
 * the old Settings page.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Loader2 } from "lucide-react";
import { useProfile, useUpdateProfile } from "@/hooks/useProfile";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { API_BASE } from "@/lib/api";

export function ClaudeProjectCard() {
  const { data: profile } = useProfile();
  const update = useUpdateProfile();
  const [url, setUrl] = useState("");
  const [saved, setSaved] = useState(false);

  // Seed the field from the account once it loads.
  useEffect(() => {
    setUrl(profile?.claude_project_url ?? "");
  }, [profile?.claude_project_url]);

  const dirty = (profile?.claude_project_url ?? "") !== url.trim();

  const handleSave = () => {
    update.mutate(
      { claude_project_url: url.trim() },
      {
        onSuccess: () => {
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        },
      },
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Claude Project</CardTitle>
        <CardDescription>
          Paste your Claude Project link. Drafts and company research open here — in
          the app <strong>and</strong> Job Catcher (this is shared, so editing it in either
          place updates both). Leave blank to use a normal Claude chat.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="claude-url">Project link</Label>
        <div className="flex gap-2">
          <Input
            id="claude-url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://claude.ai/project/…"
            spellCheck={false}
          />
          <Button onClick={handleSave} disabled={!dirty || update.isPending} className="gap-1.5">
            {update.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : saved ? (
              <Check className="h-4 w-4" />
            ) : null}
            {saved ? "Saved" : "Save"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** The list itself lives with Claude's search Rules (spec 024). */
export function SitesToSkipLink() {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
        <p className="text-sm text-muted-foreground">
          <b className="text-foreground">Sites to skip</b>: Claude never brings jobs from them or
          applies through them.
        </p>
        <Link
          to="/find/claude?view=rules#sites-to-skip"
          className="text-sm font-medium text-primary underline underline-offset-2 pointer-coarse:py-3"
        >
          Open Sites to skip
        </Link>
      </CardContent>
    </Card>
  );
}

/** Where Claude connects (spec 019): the address and the four steps, in plain words. */
export function ConnectClaudeCard() {
  const address = `${API_BASE.replace(/\/+$/, "")}/mcp`;
  const [copied, setCopied] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Connect Claude (optional)</CardTitle>
        <CardDescription>
          Lets your own Claude save jobs here, read your profile, search for you and apply with
          you. Not needed for anything else in the app.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ol className="list-decimal space-y-1 pl-5">
          <li>
            On claude.ai, open <b>Settings › Connectors</b> and press <b>Add custom connector</b>.
          </li>
          <li>Name it Job Enhancer and paste this address. Leave everything else empty.</li>
          <li>Press Connect, sign in here if asked, then press Approve.</li>
          <li>In a chat, try: “List my saved jobs”.</li>
        </ol>
        <div className="flex gap-2">
          <Input readOnly value={address} aria-label="Connector address" className="font-mono text-xs" />
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(address);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              } catch {
                // select it by hand
              }
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
