import { UITypes } from 'nocodb-sdk';
import { handleCurrentUserFilter } from './conditionHelpers';

const column = (uidt: UITypes) => ({ uidt } as any);
const filter = (value: any) => ({ value } as any);
const context = (overrides: Record<string, any> = {}) =>
  ({ user: { id: 'us_me' }, is_public: false, ...overrides } as any);

const run = (opts: { uidt?: UITypes; value: any; ctx?: any }) => {
  const setVal = jest.fn();
  handleCurrentUserFilter(opts.ctx ?? context(), {
    column: column(opts.uidt ?? UITypes.User),
    filter: filter(opts.value),
    setVal,
  });
  return setVal;
};

describe('handleCurrentUserFilter', () => {
  it('resolves a single @me token to the viewer id', () => {
    expect(run({ value: '@me' })).toHaveBeenCalledWith('us_me');
  });

  it('resolves @me inside a multi-value list', () => {
    expect(run({ value: '@me,us_other' })).toHaveBeenCalledWith(
      'us_me,us_other',
    );
    expect(run({ value: ' @me ' })).toHaveBeenCalledWith('us_me');
  });

  it('matches the token case-insensitively', () => {
    expect(run({ value: '@ME' })).toHaveBeenCalledWith('us_me');
  });

  it('works for CreatedBy and LastModifiedBy', () => {
    expect(run({ uidt: UITypes.CreatedBy, value: '@me' })).toHaveBeenCalledWith(
      'us_me',
    );
    expect(
      run({ uidt: UITypes.LastModifiedBy, value: '@me' }),
    ).toHaveBeenCalledWith('us_me');
  });

  it('ignores non-user columns', () => {
    expect(
      run({ uidt: UITypes.SingleLineText, value: '@me' }),
    ).not.toHaveBeenCalled();
  });

  it('does not replace substring or email-like values', () => {
    expect(run({ value: 'foo@me' })).not.toHaveBeenCalled();
    expect(run({ value: 'me@example.com' })).not.toHaveBeenCalled();
  });

  it('uses a non-matching sentinel for public requests', () => {
    expect(
      run({ value: '@me', ctx: context({ is_public: true }) }),
    ).toHaveBeenCalledWith('___false');
  });

  it('uses a non-matching sentinel when there is no viewer', () => {
    expect(
      run({ value: '@me', ctx: context({ user: undefined }) }),
    ).toHaveBeenCalledWith('___false');
  });

  it('does nothing when the value has no token or is not a string', () => {
    expect(run({ value: 'us_other' })).not.toHaveBeenCalled();
    expect(run({ value: null })).not.toHaveBeenCalled();
    expect(run({ value: 123 })).not.toHaveBeenCalled();
  });
});
