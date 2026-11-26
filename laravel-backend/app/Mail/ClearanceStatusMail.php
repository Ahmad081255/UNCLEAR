<?php

namespace App\Mail;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

class ClearanceStatusMail extends Mailable implements ShouldQueue
{
    use Queueable, SerializesModels;

    public function __construct(
        public readonly string $recipientName,
        public readonly string $subjectLine,
        public readonly string $headingText,
        public readonly string $bodyMessage,
        public readonly ?string $referenceCode = null,
        public readonly ?string $statusLabel = null,
        public readonly array $details = [],
    ) {}

    public function envelope(): Envelope
    {
        return new Envelope(
            subject: $this->subjectLine,
        );
    }

    public function content(): Content
    {
        $institution = e((string) config('clearance.institution_name', 'MIVA Open University, Abuja'));
        $name = e($this->recipientName);
        $heading = e($this->headingText);
        $body = e($this->bodyMessage);
        $ref = $this->referenceCode ? e($this->referenceCode) : null;
        $status = $this->statusLabel ? e($this->statusLabel) : null;

        $rows = '';
        if ($ref) {
            $rows .= "<tr><td style='padding:8px 12px;border-bottom:1px solid #E2E8F0;font-weight:600;color:#475569;'>Reference Code</td><td style='padding:8px 12px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:700;color:#0F2544;'>{$ref}</td></tr>";
        }
        foreach ($this->details as $label => $value) {
            $rows .= "<tr><td style='padding:8px 12px;border-bottom:1px solid #E2E8F0;font-weight:600;color:#475569;'>" . e((string) $label) . "</td><td style='padding:8px 12px;border-bottom:1px solid #E2E8F0;color:#0F172A;'>" . e((string) $value) . '</td></tr>';
        }

        $badge = $status
            ? "<p style='display:inline-block;padding:4px 10px;border-radius:6px;background:#F0F9FF;border:1px solid #BAE6FD;color:#0369A1;font-size:12px;font-weight:700;'>{$status}</p>"
            : '';
        $table = $rows
            ? "<table width='100%' cellspacing='0' cellpadding='0' style='border:1px solid #E2E8F0;border-collapse:collapse;background:#F8FAFC;margin-top:14px;'>{$rows}</table>"
            : '';

        $html = "<!doctype html><html><body style='font-family:Arial,sans-serif;background:#F8FAFC;padding:24px;color:#0F172A;'>"
            . "<div style='max-width:600px;margin:0 auto;background:#FFF;border:1px solid #E2E8F0;border-radius:8px;overflow:hidden;'>"
            . "<div style='background:#0F2544;color:#FFF;padding:20px 24px;border-bottom:4px solid #0F766E;'>"
            . "<div style='font-size:12px;color:#99F6E4;font-weight:700;'>{$institution}</div>"
            . "<div style='font-size:18px;font-weight:700;margin-top:4px;'>UniClear Clearance Notification</div>"
            . '</div>'
            . "<div style='padding:24px;'>"
            . "<p>Hello <strong>{$name}</strong>,</p>"
            . "<h2 style='margin:0 0 10px;font-size:17px;'>{$heading}</h2>"
            . $badge
            . "<p style='line-height:1.6;color:#334155;'>{$body}</p>"
            . $table
            . '</div></div></body></html>';

        return new Content(
            htmlString: $html,
        );
    }
}
