import type { ReactNode } from 'react';
import type { AIProposal } from './aiService';

interface AIProposalInlineProps {
  proposal: AIProposal;
  proposedContent: ReactNode;
  onAccept: (proposal: AIProposal) => void;
  onReject: (proposal: AIProposal) => void;
}

const formatOriginal = (value: string | string[]) =>
  Array.isArray(value) ? value.join('\n') : value;

export const AIProposalInline = ({
  proposal,
  proposedContent,
  onAccept,
  onReject,
}: AIProposalInlineProps) => (
  <div className="aiProposalInline" data-ai-proposal={proposal.id}>
    <span className="aiProposalBadge">AI proposal</span>
    <div className="aiProposalContent">{proposedContent}</div>
    <details className="aiProposalComparison">
      <summary>Original</summary>
      <pre>{formatOriginal(proposal.original)}</pre>
    </details>
    <div className="aiProposalActions">
      <button type="button" disabled={proposal.stale} onClick={() => onAccept(proposal)}>Accept</button>
      <button type="button" onClick={() => onReject(proposal)}>Reject</button>
    </div>
  </div>
);

