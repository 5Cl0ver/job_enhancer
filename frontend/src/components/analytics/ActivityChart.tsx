import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { format, parseISO } from "date-fns";

interface WeeklyActivity {
  week_start: string;
  count: number;
}

interface ActivityChartProps {
  data: WeeklyActivity[];
}

export function ActivityChart({ data }: ActivityChartProps) {
  const chartData = data.map((d) => ({
    week: format(parseISO(d.week_start), "MMM d"),
    applications: d.count,
  }));

  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={chartData} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--divider)" vertical={false} />
        <XAxis
          dataKey="week"
          tick={{ fontSize: 11, fill: "var(--quiet)" }}
          tickLine={false}
          axisLine={false}
          className="text-muted-foreground"
        />
        <YAxis
          tick={{ fontSize: 11, fill: "var(--quiet)" }}
          tickLine={false}
          axisLine={false}
          allowDecimals={false}
          className="text-muted-foreground"
        />
        <Tooltip
          contentStyle={{
            borderRadius: "8px",
            border: "1px solid var(--border)",
            background: "var(--card)",
            color: "var(--card-foreground)",
            fontSize: "12px",
          }}
          cursor={{ fill: "var(--muted)" }}
        />
        <Bar
          dataKey="applications"
          name="Applications"
          fill="var(--primary)"
          radius={[4, 4, 0, 0]}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
