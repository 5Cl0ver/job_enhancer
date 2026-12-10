import { useNavigate, useSearchParams } from "react-router-dom";
import { useCallback, useState } from "react";
import { MapPin, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FIND } from "@/lib/find";

interface SearchBarProps {
  defaultQuery?: string;
  defaultLocation?: string;
}

export function SearchBar({ defaultQuery = "", defaultLocation = "" }: SearchBarProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(defaultQuery);
  const [location, setLocation] = useState(defaultLocation);

  const handleSearch = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!query.trim()) return;

      const params = new URLSearchParams(searchParams.toString());
      params.set("q", query.trim());
      if (location.trim()) {
        params.set("location", location.trim());
      } else {
        params.delete("location");
      }
      params.set("page", "1");
      navigate(`${FIND.boards}?${params.toString()}`);
    },
    [query, location, navigate, searchParams],
  );

  // One big bar (spec 061): what, where, Search.
  const field =
    "flex h-13 min-w-0 items-center gap-3 rounded-xl bg-background px-3.5 focus-within:ring-2 focus-within:ring-ring";
  const input =
    "h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-quiet md:text-[17px]";
  return (
    <form
      onSubmit={handleSearch}
      role="search"
      className="flex w-full flex-col gap-2.5 rounded-[20px] border bg-card p-2.5 sm:flex-row sm:items-center"
    >
      <label className={`${field} sm:flex-[3]`}>
        <Search className="h-5 w-5 shrink-0 text-quiet" aria-hidden />
        <input
          type="text"
          placeholder="Job title or keywords"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={input}
          aria-label="Search query"
        />
      </label>
      <label className={`${field} sm:flex-[2]`}>
        <MapPin className="h-5 w-5 shrink-0 text-quiet" aria-hidden />
        <input
          type="text"
          placeholder="Where (optional)"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          className={input}
          aria-label="Location"
        />
      </label>
      <Button type="submit" disabled={!query.trim()} className="h-13 rounded-xl px-7 text-[15px]">
        Search
      </Button>
    </form>
  );
}
