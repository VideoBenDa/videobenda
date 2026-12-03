export default function TypingIndicator({
  label = "Antwort wird erstellt",
  variant = "chat"
}: {
  label?: string;
  variant?: "chat" | "image";
}) {
  return (
    <div className={`typing typing-${variant}`} role="status" aria-live="polite">
      <span className="typing-dots">
        <span className="typing-dot" />
        <span className="typing-dot" />
        <span className="typing-dot" />
      </span>
      <span className="typing-label">{label}</span>
    </div>
  );
}

