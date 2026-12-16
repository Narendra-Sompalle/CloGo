# Certification roadmap JSON upload

Open **Admin → Certification roadmaps → Upload JSON** and submit one organization’s file at a time. Download the existing Azure, AWS, or Google Cloud roadmaps, or copy the new organization template from the upload screen.

Each UTF-8 file uses this structure.

```json
{
  "schema_version": 1,
  "provider": {
    "slug": "your-organization",
    "name": "Your organization"
  },
  "roadmaps": [
    {
      "id": "your-organization-certification-path",
      "area": "Networking",
      "role": "Network Engineer",
      "title": "Build a network engineering path",
      "summary": "Learn networking fundamentals, then prepare for the certification.",
      "steps": [
        {
          "name": "Certification name",
          "exam": "EXAM-101",
          "note": "Complete the preparation material before the exam.",
          "url": "",
          "optional": false,
          "required": true
        }
      ]
    }
  ]
}
```

- Use the organization slug and roadmap ID shown in the manual editor to update an existing roadmap. Keep both stable when renaming titles. For a new organization, choose a lowercase slug and prefix roadmap IDs with that slug to keep them unique across organizations.
- Put milestones in display order. Use the exam code if the issuer provides one, or a label such as `Professional`. The `note`, `url`, `optional`, and `required` fields can be omitted. Supply an HTTP or HTTPS URL for an official link. Use one flag at most when marking a milestone as optional or explicitly required.
- Submit up to 100 roadmaps in a file and up to 50 steps per roadmap. A successful upload updates the listed roadmaps as a group and leaves omitted roadmaps available. If a field fails validation, its error shows the zero-based roadmap and step indices in the file.
- Open **Existing roadmaps → Edit** to make changes after publishing. A subsequent upload for the same roadmap ID applies the file’s roadmap details and step order.

Imports publish roadmap milestones to Certifications and link them to matching credentials where available. Use **Certification onboarding** to add course content or manage standalone credential records.
