import { h } from '@ton-ai/atom/jsx-runtime';

interface ShimmerProps {
  className?: string;
  bright?: boolean;
}

export function Shimmer({ className = '', bright = false }: ShimmerProps) {
  return <div class={'Shimmer' + (bright ? ' Shimmer_bright' : '') + (className ? ' ' + className : '')} aria-hidden="true" />;
}
