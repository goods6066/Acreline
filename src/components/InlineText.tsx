export type TextPart = string | { label: string; href: string }

export function InlineText({ parts }: { parts: TextPart[] }) {
  return (
    <>
      {parts.map((part, i) =>
        typeof part === 'string' ? (
          part
        ) : (
          <a
            key={i}
            href={part.href}
            className="text-fg underline underline-offset-2 transition-colors hover:text-accent"
          >
            {part.label}
          </a>
        ),
      )}
    </>
  )
}
