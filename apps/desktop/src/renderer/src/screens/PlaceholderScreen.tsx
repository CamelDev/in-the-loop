import { useParams } from "react-router-dom";
import { BackLink } from "../components/NavigationHistory";

export interface PlaceholderScreenProps {
  title: string;
  milestone: string;
}

/** Minimal route placeholder for screens implemented in later milestones (M4–M9). */
export function PlaceholderScreen({ title, milestone }: PlaceholderScreenProps) {
  const params = useParams();
  const detail = Object.values(params).filter(Boolean).join(" / ");

  return (
    <main className="single-col">
      <div className="card">
        <h1>{title}</h1>
        {detail && <p className="mono muted">{detail}</p>}
        <p className="sub">Scheduled for milestone {milestone}.</p>
        <div>
          <BackLink className="btn" />
        </div>
      </div>
    </main>
  );
}
