// Lab page (invented company), 085 B1: boxes drawn by a real library (Ant
// Design 5), as a site built with it draws them — a Switch (a button with
// role=switch), an agreement Switch, a DatePicker you can type in (its
// format said in its placeholder), a DatePicker that is read-only (a date is
// only picked in its calendar), and a Slider. Everything lives in the form's
// state, exposed as window.__formData() so tests check what the PAGE holds.
import React from "react";
import { createRoot } from "react-dom/client";
import { DatePicker, Form, Input, Slider, Switch } from "antd";

function App() {
  const [form] = Form.useForm();
  window.__formData = () => {
    const v = form.getFieldsValue(true);
    return { ...v, start: v.start ? v.start.format("YYYY-MM-DD") : null, interview: v.interview ? v.interview.format("YYYY-MM-DD") : null };
  };
  return (
    <Form form={form} layout="vertical" name="apply" style={{ maxWidth: 520 }}>
      <h1>Yard Supervisor</h1>
      <Form.Item label="First name" name="first_name">
        <Input />
      </Form.Item>
      <Form.Item label="Email" name="email">
        <Input />
      </Form.Item>
      <Form.Item label="Are you available for overtime?" name="overtime" valuePropName="checked">
        <Switch />
      </Form.Item>
      <Form.Item label="I agree to the privacy policy" name="privacy" valuePropName="checked">
        <Switch />
      </Form.Item>
      <Form.Item label="When can you start?" name="start">
        <DatePicker format="MM/DD/YYYY" placeholder="MM/DD/YYYY" />
      </Form.Item>
      <Form.Item label="Preferred interview date" name="interview">
        <DatePicker inputReadOnly placeholder="Select a date" />
      </Form.Item>
      <Form.Item label="How much travel are you open to?" name="travel">
        <Slider />
      </Form.Item>
      <button type="submit">Submit application</button>
    </Form>
  );
}

createRoot(document.getElementById("root")).render(<App />);
