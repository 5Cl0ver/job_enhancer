// Lab page (invented company): a Dayforce-style application, built the way
// Dayforce builds its own (spec 041) — Ant Design's Form, Select and Input
// with Dayforce's own field ids, its "+1" dialing-code picker beside each
// phone box, a State list that loads after the Country is chosen, a City
// the page empties when the State changes, an "Import Resume" box that reads
// the résumé into the form, and an Update button per section that turns the
// section into a read-only summary. Everything lives in the form's state,
// exposed as window.__formData() so tests check what the PAGE holds.
//
// ?import=0 turns the résumé reading off; ?importMs=N: the upload (and
// Dayforce's reading, on its server) takes N ms.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Button, Checkbox, Form, Input, InputNumber, Select, Space, Upload } from "antd";

const params = new URLSearchParams(location.search);
const IMPORTS = params.get("import") !== "0";
const IMPORT_MS = Number(params.get("importMs") || 400);

// What Dayforce's own résumé reading finds in the invented résumé.
const READ_FROM_RESUME = { email: "wren.calloway@resume.example", address1: "12 Ferry Lane" };

// Dayforce lists every country by its dialing code ("🇺🇸 +1 United States"),
// shows only "🇺🇸 +1" once chosen, and searches "+1 🇺🇸 United States".
const DIAL = [
  ["AG", "1", "Antigua & Barbuda", "🇦🇬"],
  ["CA", "1", "Canada", "🇨🇦"],
  ["US", "1", "United States", "🇺🇸"],
  ["GB", "44", "United Kingdom", "🇬🇧"],
  ["MX", "52", "Mexico", "🇲🇽"],
];
const DIAL_OPTIONS = DIAL.map(([value, code, name, flag]) => ({
  value,
  search: `+${code} ${flag} ${name}`,
  shortLabel: <span>{flag} +{code}</span>,
  label: <span>{flag} +{code} {name}</span>,
}));

const COUNTRIES = [
  { value: "CAN", label: "Canada" },
  { value: "MEX", label: "Mexico" },
  { value: "USA", label: "United States" },
];
const STATES = {
  USA: ["Alabama", "California", "Oregon", "Washington"].map((s) => ({ value: s.slice(0, 2).toUpperCase(), label: s })),
  CAN: ["Alberta", "Ontario"].map((s) => ({ value: s.slice(0, 2).toUpperCase(), label: s })),
  MEX: [{ value: "JA", label: "Jalisco" }],
};
const CONTACT = [
  { value: "Email", label: "Email" },
  { value: "Home", label: "Home Phone" },
  { value: "Mobile", label: "Mobile Phone" },
];
const SOURCES = ["Northwind's Website", "Other", "Employee Referral", "Recruiter", "LinkedIn", "Agency", "Indeed"].map((s) => ({ value: s, label: s }));
const PREFIX = ["Mr", "Mrs", "Miss", "Ms", "Dr"].map((s, i) => ({ value: i + 1, label: s }));
const SUFFIX = ["II", "III", "JR", "SR"].map((s, i) => ({ value: i + 1, label: s }));

const search = (input, option) => String(option?.search ?? option?.label ?? "").toLowerCase().includes(input.toLowerCase());

/** A phone box with Dayforce's dialing-code picker in front of it. */
function Phone({ name, label, required, form, test }) {
  const code = Form.useWatch(["personalInfo", `${name}CountryCode`], form);
  return (
    <Form.Item
      label={label}
      name={["personalInfo", name]}
      dependencies={[["personalInfo", `${name}CountryCode`]]}
      rules={[
        { required, message: `${label} is required` },
        () => ({
          // Dayforce can't read a number without its country: "invalid".
          validator: (_, v) => (!v || code ? Promise.resolve() : Promise.reject(new Error("The number is invalid"))),
        }),
      ]}
    >
      <PhoneInput form={form} name={name} test={test} />
    </Form.Item>
  );
}

function PhoneInput({ value, onChange, onBlur, form, name, test }) {
  const code = Form.useWatch(["personalInfo", `${name}CountryCode`], form);
  return (
    <Space.Compact block>
      <Select
        aria-label="Country dialing code"
        test-id={`${test}-phone-dropdown`}
        className="w-36"
        showSearch
        filterOption={search}
        options={DIAL_OPTIONS}
        optionLabelProp="shortLabel"
        popupMatchSelectWidth={false}
        style={{ width: 110 }}
        value={code}
        onChange={(v) => form.setFieldValue(["personalInfo", `${name}CountryCode`], v)}
      />
      <Input autoComplete="tel-national" value={value} onChange={(e) => onChange?.(e.target.value)} onBlur={onBlur} id={`jobPostingApplication_personalInfo_${name}`} />
    </Space.Compact>
  );
}

/**
 * Dayforce's résumé box. There are two, one form field: "Import Resume" at the
 * top and the Resume Upload box. Either way the résumé goes to Dayforce,
 * which reads it; when the upload is done the form is filled from it.
 */
function ResumeBox({ form, label }) {
  return (
    <Form.Item label={label} name={["files", "resume"]} valuePropName="fileList" getValueFromEvent={(e) => e?.fileList}>
      <Upload
        maxCount={1}
        customRequest={({ onSuccess }) => {
          window.__uploads = (window.__uploads || 0) + 1;
          setTimeout(() => {
            if (IMPORTS) {
              form.setFieldValue(["personalInfo", "email"], READ_FROM_RESUME.email);
              form.setFieldValue(["personalInfo", "address1"], READ_FROM_RESUME.address1);
              window.__readAt = Date.now();
            }
            onSuccess({});
          }, IMPORT_MS);
        }}
      >
        <Button>Import Resume</Button>
      </Upload>
    </Form.Item>
  );
}

/** A section with Dayforce's Update / Cancel: Update checks it, then shows it read-only. */
function Section({ form, title, heading = "h2", paths, children, summary }) {
  const [readOnly, setReadOnly] = useState(false);
  const H = heading;
  const update = async () => {
    try {
      await form.validateFields(paths, { recursive: true });
      setReadOnly(true);
    } catch {
      /* the errors show under the boxes */
    }
  };
  return (
    <section>
      {title && <H>{title}</H>}
      {readOnly ? (
        <div className="summary">
          {summary()}
          <Button onClick={() => setReadOnly(false)}>Edit</Button>
        </div>
      ) : (
        <>
          {children}
          <Space>
            <Button type="primary" htmlType="button" onClick={update} aria-label={`Update ${title || "Personal Information"}`}>
              Update
            </Button>
            <Button htmlType="reset" aria-label={`Cancel ${title || "Personal Information"} changes`}>
              Cancel
            </Button>
          </Space>
        </>
      )}
    </section>
  );
}

function App() {
  const [form] = Form.useForm();
  const country = Form.useWatch(["personalInfo", "countryCode"], form);
  const eduCountry = Form.useWatch(["educationHistory", 0, "countryCode"], form);
  const workCountry = Form.useWatch(["workHistory", 0, "countryCode"], form);
  // The State list loads a moment after the Country is chosen.
  const [states, setStates] = useState({});
  const loadStates = (key, c) => {
    setStates((s) => ({ ...s, [key]: [] }));
    setTimeout(() => setStates((s) => ({ ...s, [key]: STATES[c] || [] })), 300);
  };
  window.__formData = () => form.getFieldsValue(true);
  const v = (path) => String(form.getFieldValue(path) ?? "");
  return (
    <Form
      form={form}
      name="jobPostingApplication"
      layout="vertical"
      onValuesChange={(changed) => {
        // When the first box was filled (the résumé's reading isn't a change of a box).
        if (!changed.files) window.__firstFillAt ||= Date.now();
        const p = changed.personalInfo || {};
        if ("countryCode" in p) {
          form.setFieldValue(["personalInfo", "stateCode"], undefined);
          loadStates("personal", p.countryCode);
        }
        // Dayforce empties the City when the State changes.
        if ("stateCode" in p) form.setFieldValue(["personalInfo", "city"], "");
        const e = changed.educationHistory?.[0] || {};
        if ("countryCode" in e) loadStates("edu", e.countryCode);
        const w = changed.workHistory?.[0] || {};
        if ("countryCode" in w) loadStates("work", w.countryCode);
      }}
    >
      <h1>Candidate Info</h1>
      <div className="import-resume-section">
        <p>Click Import Resume to add this information from your resume. You can also enter the information manually in the fields below.</p>
        <ResumeBox form={form} />
      </div>
      <Section
        form={form}
        heading="h3"
        paths={["personalInfo"]}
        summary={() => (
          <p>
            {v(["personalInfo", "firstName"])} {v(["personalInfo", "lastName"])} · {v(["personalInfo", "email"])} · {v(["personalInfo", "city"])}
          </p>
        )}
      >
        <Form.Item label="Email Address" name={["personalInfo", "email"]} rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item
          label="Confirm Email Address"
          name={["personalInfo", "confirmEmail"]}
          dependencies={[["personalInfo", "email"]]}
          rules={[
            { required: true },
            ({ getFieldValue }) => ({
              validator: (_, val) => (!val || val === getFieldValue(["personalInfo", "email"]) ? Promise.resolve() : Promise.reject(new Error("Email does not match"))),
            }),
          ]}
        >
          <Input autoComplete="off" />
        </Form.Item>
        <Form.Item label="Prefix" name={["personalInfo", "prefixId"]}>
          <Select showSearch filterOption={search} options={PREFIX} allowClear />
        </Form.Item>
        <Form.Item label="First Name" name={["personalInfo", "firstName"]} rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item label="Middle Name" name={["personalInfo", "middleName"]}>
          <Input />
        </Form.Item>
        <Form.Item label="Last Name" name={["personalInfo", "lastName"]} rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item label="Suffix" name={["personalInfo", "suffixId"]}>
          <Select showSearch filterOption={search} options={SUFFIX} allowClear />
        </Form.Item>
        <Form.Item label="LinkedIn Profile" name={["personalInfo", "linkedInURL"]}>
          <Input />
        </Form.Item>
        <Phone form={form} name="homePhone" label="Home Phone Number" test="personal-info-home" />
        <Form.Item name={["personalInfo", "homePhoneCountryCode"]} hidden>
          <Input />
        </Form.Item>
        <Phone form={form} name="mobilePhone" label="Mobile Phone Number" required test="personal-info-mobile" />
        <Form.Item name={["personalInfo", "mobilePhoneCountryCode"]} hidden>
          <Input />
        </Form.Item>
        <Form.Item label="Preferred Contact Method" name={["personalInfo", "preferredContactMethod"]} rules={[{ required: true }]}>
          <Select showSearch filterOption={search} options={CONTACT} allowClear />
        </Form.Item>
        <Form.Item label="Country" name={["personalInfo", "countryCode"]} rules={[{ required: true }]}>
          <Select showSearch filterOption={search} options={COUNTRIES} />
        </Form.Item>
        <Form.Item label="State/Province" name={["personalInfo", "stateCode"]} rules={[{ required: true }]}>
          <Select showSearch filterOption={search} options={states.personal || []} disabled={!country} />
        </Form.Item>
        <Form.Item label="Address Line 1" name={["personalInfo", "address1"]} rules={[{ required: true }]}>
          <Input maxLength={70} />
        </Form.Item>
        <Form.Item label="Address Line 2" name={["personalInfo", "address2"]}>
          <Input maxLength={70} />
        </Form.Item>
        <Form.Item label="Address Line 3" name={["personalInfo", "address3"]}>
          <Input maxLength={70} />
        </Form.Item>
        <Form.Item label="City" name={["personalInfo", "city"]} rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item label="Zip / Postal Code" name={["personalInfo", "postalCode"]} rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item label="How did you hear about this job?" name={["personalInfo", "candidateSource"]} rules={[{ required: true }]}>
          <Select showSearch filterOption={search} options={SOURCES} />
        </Form.Item>
      </Section>

      <section>
        <h2>Resume Upload</h2>
        <ResumeBox form={form} label="Attachment:" />
      </section>
      <section>
        <h2>Cover Letter</h2>
        <Form.Item name={["files", "coverLetter"]} valuePropName="fileList" getValueFromEvent={(e) => e?.fileList}>
          <Upload beforeUpload={() => false} maxCount={1}>
            <Button>Add Cover Letter</Button>
          </Upload>
        </Form.Item>
      </section>

      <Section form={form} title="Education History" paths={["educationHistory"]} summary={() => <p>{v(["educationHistory", 0, "schoolName"])}</p>}>
        <Form.Item label="Degree" name={["educationHistory", 0, "degreeName"]} rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name={["educationHistory", 0, "notCompleted"]} valuePropName="checked">
          <Checkbox>Not Completed</Checkbox>
        </Form.Item>
        <Form.Item label="Major" name={["educationHistory", 0, "majorName"]}>
          <Input />
        </Form.Item>
        <Form.Item label="Minor" name={["educationHistory", 0, "minorName"]}>
          <Input />
        </Form.Item>
        <Form.Item label="Start Date" name={["educationHistory", 0, "effectiveStart"]} rules={[{ required: true, message: "Start Date is required" }]}>
          <Input type="date" />
        </Form.Item>
        <Form.Item label="End Date" name={["educationHistory", 0, "effectiveEnd"]}>
          <Input type="date" />
        </Form.Item>
        <Form.Item label="School" name={["educationHistory", 0, "schoolName"]} rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item label="Country" name={["educationHistory", 0, "countryCode"]}>
          <Select showSearch filterOption={search} options={COUNTRIES} />
        </Form.Item>
        <Form.Item label="State/Province" name={["educationHistory", 0, "stateCode"]}>
          <Select showSearch filterOption={search} options={states.edu || []} disabled={!eduCountry} />
        </Form.Item>
        <Form.Item label="City" name={["educationHistory", 0, "city"]}>
          <Input />
        </Form.Item>
        <Form.Item label="G.P.A." name={["educationHistory", 0, "gpa"]}>
          <InputNumber />
        </Form.Item>
      </Section>

      <Section form={form} title="Employment History" paths={["workHistory"]} summary={() => <p>{v(["workHistory", 0, "companyName"])}</p>}>
        <Form.Item label="Position Title" name={["workHistory", 0, "title"]} rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name={["workHistory", 0, "isCurrent"]} valuePropName="checked">
          <Checkbox>Current Job</Checkbox>
        </Form.Item>
        <Form.Item label="Employer Name" name={["workHistory", 0, "companyName"]} rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item label="Start Date" name={["workHistory", 0, "effectiveStart"]} rules={[{ required: true }]}>
          <Input type="date" />
        </Form.Item>
        <Form.Item label="End Date" name={["workHistory", 0, "effectiveEnd"]}>
          <Input type="date" />
        </Form.Item>
        <Form.Item label="Country" name={["workHistory", 0, "countryCode"]}>
          <Select showSearch filterOption={search} options={COUNTRIES} />
        </Form.Item>
        <Form.Item label="State/Province" name={["workHistory", 0, "stateCode"]}>
          <Select showSearch filterOption={search} options={states.work || []} disabled={!workCountry} />
        </Form.Item>
        <Form.Item label="City" name={["workHistory", 0, "city"]}>
          <Input />
        </Form.Item>
        <Form.Item label="Division / Dept." name={["workHistory", 0, "department"]}>
          <Input />
        </Form.Item>
        <Form.Item label="Supervisor" name={["workHistory", 0, "supervisor"]}>
          <Input />
        </Form.Item>
        <Form.Item label="Salary" name={["workHistory", 0, "salary"]}>
          <Input />
        </Form.Item>
        <Form.Item label="Reason For Leaving?" name={["workHistory", 0, "reasonForLeaving"]}>
          <Input.TextArea />
        </Form.Item>
        <Form.Item label="Duties and Responsibilities" name={["workHistory", 0, "description"]}>
          <Input.TextArea />
        </Form.Item>
      </Section>
    </Form>
  );
}

createRoot(document.getElementById("root")).render(<App />);
