import { useNavigate, useSearchParams } from "react-router-dom";
import { useCallback } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FIND } from "@/lib/find";
import { cn } from "@/lib/utils";

/** Filters as a row of chips (spec 061): each one a rounded pill. */
const CHIP =
  "h-9 w-auto gap-1.5 rounded-full border-border bg-card px-3.5 text-sm max-md:h-11 pointer-coarse:h-11";

// Radix Select forbids empty-string item values — use sentinels.
const ANY = "any";

const JOB_TYPES = [
  { value: ANY, label: "All types" },
  { value: "FULLTIME", label: "Full-time" },
  { value: "PARTTIME", label: "Part-time" },
  { value: "CONTRACT", label: "Contract" },
  { value: "INTERNSHIP", label: "Internship" },
];

const SALARY_MIN_OPTIONS = [
  { value: ANY, label: "Any salary" },
  { value: "30000", label: "$30k+" },
  { value: "50000", label: "$50k+" },
  { value: "80000", label: "$80k+" },
  { value: "100000", label: "$100k+" },
  { value: "150000", label: "$150k+" },
];

const SALARY_MAX_OPTIONS = [
  { value: ANY, label: "No max" },
  { value: "60000", label: "Up to $60k" },
  { value: "100000", label: "Up to $100k" },
  { value: "150000", label: "Up to $150k" },
  { value: "200000", label: "Up to $200k" },
];

const EXPERIENCE_OPTIONS = [
  { value: ANY, label: "Any level" },
  { value: "entry", label: "Entry level" },
  { value: "mid", label: "Mid level" },
  { value: "senior", label: "Senior" },
];

export function SearchFilters() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const remoteOnly = searchParams.get("remote_only") === "true";
  const jobType = searchParams.get("job_type") ?? ANY;
  const salaryMin = searchParams.get("salary_min") ?? ANY;
  const salaryMax = searchParams.get("salary_max") ?? ANY;
  const experience = searchParams.get("experience") ?? ANY;

  const updateParam = useCallback(
    (key: string, value: string | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value && value !== ANY) {
        params.set(key, value);
      } else {
        params.delete(key);
      }
      params.set("page", "1");
      navigate(`${FIND.boards}?${params.toString()}`);
    },
    [navigate, searchParams],
  );

  const activeCount = [
    remoteOnly,
    jobType !== ANY,
    salaryMin !== ANY,
    salaryMax !== ANY,
    experience !== ANY,
  ].filter(Boolean).length;

  const clearFilters = () => {
    const params = new URLSearchParams();
    const q = searchParams.get("q");
    const location = searchParams.get("location");
    if (q) params.set("q", q);
    if (location) params.set("location", location);
    navigate(`${FIND.boards}?${params.toString()}`);
  };

  return (
    // One row of chips; on a phone it scrolls sideways instead of stacking.
    <div className="-mx-4 flex max-w-[calc(100%+2rem)] items-center gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:overflow-visible md:p-0 [&>*]:shrink-0">
      <button
        type="button"
        aria-label="Remote only"
        aria-pressed={remoteOnly}
        onClick={() => updateParam("remote_only", remoteOnly ? null : "true")}
        className={cn(
          "inline-flex h-9 items-center rounded-full border px-3.5 text-sm transition-colors max-md:h-11 pointer-coarse:h-11",
          remoteOnly
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-card text-foreground hover:bg-accent",
        )}
      >
        Remote only
      </button>

      <Select
        value={jobType}
        onValueChange={(value) => updateParam("job_type", value)}
      >
        <SelectTrigger className={CHIP} aria-label="Job type">
          <SelectValue placeholder="Job type" />
        </SelectTrigger>
        <SelectContent>
          {JOB_TYPES.map((t) => (
            <SelectItem key={t.value} value={t.value}>
              {t.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={salaryMin}
        onValueChange={(value) => updateParam("salary_min", value)}
      >
        <SelectTrigger className={CHIP} aria-label="Minimum salary">
          <SelectValue placeholder="Min salary" />
        </SelectTrigger>
        <SelectContent>
          {SALARY_MIN_OPTIONS.map((s) => (
            <SelectItem key={s.value} value={s.value}>
              {s.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={salaryMax}
        onValueChange={(value) => updateParam("salary_max", value)}
      >
        <SelectTrigger className={CHIP} aria-label="Maximum salary">
          <SelectValue placeholder="Max salary" />
        </SelectTrigger>
        <SelectContent>
          {SALARY_MAX_OPTIONS.map((s) => (
            <SelectItem key={s.value} value={s.value}>
              {s.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={experience}
        onValueChange={(value) => updateParam("experience", value)}
      >
        <SelectTrigger className={CHIP} aria-label="Experience level">
          <SelectValue placeholder="Experience" />
        </SelectTrigger>
        <SelectContent>
          {EXPERIENCE_OPTIONS.map((e) => (
            <SelectItem key={e.value} value={e.value}>
              {e.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {activeCount > 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={clearFilters}
          className="h-9 rounded-full text-sm max-md:h-11"
        >
          Clear filters
          <Badge variant="secondary" className="ml-1">
            {activeCount}
          </Badge>
        </Button>
      )}
    </div>
  );
}
