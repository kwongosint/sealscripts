import { describe, it, expect } from 'vitest';
import { parseCsv, dayAt, readLibrary } from '../src/lib/library';

describe('library CSV', () => {
	it('parses quoted fields with commas, quotes and newlines', () => {
		expect(parseCsv('a,"b, c","say ""hi""\nthere"\r\n1,2,3\n')).toEqual([
			['a', 'b, c', 'say "hi"\nthere'],
			['1', '2', '3']
		]);
	});

	it('reads dates in the sheet formats', () => {
		const want = Date.UTC(2027, 1, 3, 23, 59) / 1000;
		expect(dayAt('2027-02-03', 23, 59)).toBe(want);
		expect(dayAt('2/3/2027', 23, 59)).toBe(want);
		expect(dayAt('Feb 3, 2027', 23, 59)).toBe(want);
		expect(dayAt('2027-02-30', 0, 0)).toBeNull();
		expect(dayAt('', 0, 0)).toBeNull();
	});

	it('maps the sheet columns and leaves out cut rows', () => {
		const csv = [
			'ID,Question,Region,Category,Suggested close,Needs threshold?,Check before publishing,Resolution criteria,Resolution source,Suggested open,Resolve by,Horizon,Cadence,Status',
			'SIG-1,"Will X be up, or not?",CN,macro,2027-02-25,No,,YES if up.,NBS,2027-01-15,2027-03-20,Short,Monthly,Draft',
			'SIG-2,Will Y?,SG,consumer,2027-02-25,No,,YES if so.,LTA,2027-01-15,2027-03-20,Short,Monthly,Cut',
			'SIG-3,Will Z?,SG,consumer,,No,,YES if so.,LTA,2027-01-15,2027-03-20,Short,Monthly,Ready'
		].join('\n');
		const r = readLibrary(csv);
		expect(r.left).toBe(1);
		expect(r.problems).toEqual([{ row: 4, message: 'A date is missing or unreadable.' }]);
		expect(r.drafts).toHaveLength(1);
		expect(r.drafts[0].row).toBe(2);
		expect(r.drafts[0].draft).toMatchObject({ title: 'Will X be up, or not?', region: 'CN', category: 'macro', resolution_source: 'NBS' });
		expect(r.drafts[0].draft.open_time).toBe(Date.UTC(2027, 0, 15) / 1000);
	});

	it('names missing columns', () => {
		expect(readLibrary('Question,Region\nWill?,CN').problems[0].message).toContain('Category');
	});
});
