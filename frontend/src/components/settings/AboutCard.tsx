/**
 * Settings › About (spec 049 B): the credits the job data the app ships with
 * asks for (O*NET®, CC BY 4.0), read from GET /v1/about/credits.
 */
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";

export interface Credit {
  name: string;
  text: string;
  license: string;
  license_url: string;
  url: string;
}

export function AboutCard() {
  const { data: credits = [], isError } = useQuery<Credit[]>({
    queryKey: ["about-credits"],
    queryFn: () => api.get<Credit[]>("/v1/about/credits"),
    staleTime: Infinity,
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Data credits</CardTitle>
        <CardDescription>
          Job titles and skills for every field come from public job data.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {isError && <p className="text-muted-foreground">Couldn&rsquo;t load the credits. Try again later.</p>}
        {credits.map((c) => (
          <div key={c.name} className="space-y-1">
            <p className="font-medium">
              <a href={c.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {c.name}
              </a>
            </p>
            <p className="text-muted-foreground">{c.text}</p>
            <p className="text-xs">
              License:{" "}
              <a href={c.license_url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {c.license}
              </a>
            </p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
