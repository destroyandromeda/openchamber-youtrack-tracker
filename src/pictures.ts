export interface IAttachment {
	name: string;
	url?: string | null;
	comment?: { id: string } | null;
	draft?: boolean;
	removed?: boolean;
}

export const attachmentFields = 'attachments(name,url,comment(id),draft,removed)';

const picture = /!\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^\s)]+))\s*\)(?:\{width=(\d+(?:\.\d+)?(?:%|px)?)\})?/g;

function escapeAttribute(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Resolve Markdown images against this issue's attachments, using the URL issued by YouTrack. */
export function pictures(body: string, instance: string, attachments: IAttachment[], commentId?: string): string {
	const base = new URL(`${instance.replace(/\/+$/, '')}/`);

	return body.replace(picture, (match, alt: string, angled?: string, plain?: string, width?: string) => {
		const target = angled ?? plain ?? '';
		let source = target;

		if (!/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(target)) {
			let name = target;
			try {
				name = decodeURIComponent(target);
			} catch {
				// A filename can also contain a literal percent sign.
			}

			const attachment = attachments.find((file) =>
				file.name === name && (file.comment?.id ?? undefined) === commentId && !file.draft && !file.removed);

			if (!attachment?.url) return match;
			source = attachment.url;
		}

		const url = URL.parse(source.startsWith('//') ? `${base.protocol}${source}` : source, base);
		if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return match;

		if (width) {
			return `<img src="${escapeAttribute(url.href)}" alt="${escapeAttribute(alt)}" width="${width.replace(/px$/, '')}">`;
		}
		if (target === url.href) return match;

		return `![${alt}](<${url.href}>)`;
	});
}
