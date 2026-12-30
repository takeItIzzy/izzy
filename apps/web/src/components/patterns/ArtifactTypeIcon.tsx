import type { ArtifactKind } from '@izzy/shared';
import { Code2, FileText, Film, Image as ImageIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ArtifactTypeIconProps {
  kind: ArtifactKind;
  className?: string;
}

/**
 * Semantic icon badge indicating artifact output format.
 */
export function ArtifactTypeIcon({ kind, className = 'size-3.5' }: ArtifactTypeIconProps) {
  switch (kind) {
    case 'html':
      return <Code2 className={cn('shrink-0', className, 'text-info')} />;
    case 'markdown':
      return <FileText className={cn('shrink-0', className, 'text-success')} />;
    case 'image':
      return <ImageIcon className={cn('shrink-0', className, 'text-primary-text')} />;
    case 'video':
      return <Film className={cn('shrink-0', className, 'text-warning')} />;
  }
}
