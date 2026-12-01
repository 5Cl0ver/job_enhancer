/**
 * New bot (/bots/new) and edit bot (/bots/:botId/edit), spec 046 E.
 */
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { BotEditor } from "@/components/bots/BotEditor";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBots, useDeleteBot } from "@/hooks/useBots";

export default function BotEditPage() {
  const { botId } = useParams();
  const navigate = useNavigate();
  const { data: bots, isLoading } = useBots();
  const remove = useDeleteBot();
  const bot = botId ? bots?.find((b) => b.id === botId) : undefined;

  return (
    <div className="container mx-auto max-w-2xl space-y-4 md:px-4 md:py-6">
      <Link to="/bots" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Bots
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">{botId ? "Edit bot" : "New bot"}</h1>
      {botId && isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : botId && !bot ? (
        <p className="text-sm text-muted-foreground">That bot is gone.</p>
      ) : (
        <BotEditor key={bot?.id ?? "new"} bot={bot} />
      )}
      {bot && (
        <Button
          variant="ghost"
          className="text-destructive"
          disabled={remove.isPending}
          onClick={() => {
            if (!window.confirm(`Delete ${bot.name}? Its past runs stay in history.`)) return;
            remove.mutate(bot.id, {
              onSuccess: () => navigate("/bots"),
              onError: (e) => toast.error(errorText(e, "Couldn't delete it")),
            });
          }}
        >
          <Trash2 aria-hidden /> Delete bot
        </Button>
      )}
    </div>
  );
}
