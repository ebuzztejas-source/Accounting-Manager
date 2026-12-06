// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorBanner } from './ErrorBanner';
import { ApiClientError } from '../api/client';

describe('ErrorBanner', () => {
  it('renders nothing without an error (empty state)', () => {
    const { container } = render(<ErrorBanner error={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the API error message and requestId', () => {
    const err = new ApiClientError(422, {
      code: 'VALIDATION_ERROR',
      message: 'tin must contain only digits and dashes.',
      requestId: 'req_abc123',
      layer: 'route/validation',
    });
    render(<ErrorBanner error={err} />);
    expect(screen.getByText(/tin must contain only digits/)).toBeTruthy();
    expect(screen.getByText(/req_abc123/)).toBeTruthy();
  });

  it('falls back gracefully for non-API errors', () => {
    render(<ErrorBanner error={new Error('boom')} />);
    expect(screen.getByText(/boom/)).toBeTruthy();
  });
});
