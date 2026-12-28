/** A small circle that fills up; what it means is said by the element around it. */
export function Ring({ percent, high }: { percent: number; high: boolean }) {
  return (
    <svg className="ring" viewBox="0 0 20 20" aria-hidden>
      <circle cx="10" cy="10" r="7.5" />
      <circle
        className={high ? "ring-value high" : "ring-value"}
        cx="10"
        cy="10"
        r="7.5"
        pathLength={100}
        strokeDasharray={`${Math.min(percent, 100)} 100`}
        transform="rotate(-90 10 10)"
      />
    </svg>
  );
}
