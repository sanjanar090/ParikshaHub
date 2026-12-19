
import { useState } from 'react';
import './App.css';

const districts = [
  'Hyderabad',
  'Rangareddy',
  'Medchal-Malkajgiri',
  'Warangal',
  'Karimnagar',
  'Nizamabad',
  'Khammam',
  'Nalgonda',
  'Mahabubnagar',
  'Siddipet',
];

function App() {
  const [form, setForm] = useState({
    name: '',
    dob: '',
    email: '',
    mobile: '',
    district1: '',
    district2: '',
    district3: '',
    accessibility: false,
  });

  const [photo, setPhoto] = useState(null);
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);

  function handleChange(event) {
    const { name, value, type, checked } = event.target;

    setForm((previousForm) => ({
      ...previousForm,
      [name]: type === 'checkbox' ? checked : value,
    }));

    setMessage('');
  }

  function handlePhotoChange(event) {
    const selectedFile = event.target.files[0];

    if (!selectedFile) {
      setPhoto(null);
      return;
    }

    if (!['image/jpeg', 'image/png'].includes(selectedFile.type)) {
      setPhoto(null);
      setMessage('Please upload a JPG or PNG photograph.');
      event.target.value = '';
      return;
    }

    if (selectedFile.size > 2 * 1024 * 1024) {
      setPhoto(null);
      setMessage('Photograph must be 2 MB or smaller.');
      event.target.value = '';
      return;
    }

    setPhoto(selectedFile);
    setMessage('');
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (isSubmitting) return;

    if (!photo) {
      setMessage('Please upload your photograph.');
      return;
    }

    const selectedDistricts = [
      form.district1,
      form.district2,
      form.district3,
    ];

    if (selectedDistricts.some((district) => !district)) {
      setMessage('Please select all three district preferences.');
      return;
    }

    if (new Set(selectedDistricts).size !== 3) {
      setMessage('Please select three different districts.');
      return;
    }

    if (!/^[6-9]\d{9}$/.test(form.mobile)) {
      setMessage('Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    setIsSubmitting(true);
    setMessage('');

    try {
      const response = await fetch(
        'http://localhost:4001/api/applications',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: form.name.trim(),
            dob: form.dob,
            email: form.email.trim(),
            mobile: form.mobile,
            districts: selectedDistricts,
            accessibility: form.accessibility,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        setMessage(data.message || 'Unable to submit your application.');
        return;
      }

      setIsSubmitted(true);
    } catch (error) {
      console.error('Submission error:', error);

      setMessage(
        'Cannot connect to the server. Please try again later.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="app">
      <header className="header">
        <div className="header-content">
          <div className="brand">
            <div className="brand-icon">P</div>
            <div>
              <h2>ParikshaHub</h2>
              <span>Recruitment Examination Portal</span>
            </div>
          </div>

          <div className="header-right">
            <span className="portal-status">
              <span className="status-dot"></span>
              Candidate Portal
            </span>
          </div>
        </div>
      </header>

      <main className="main">
        <section className="welcome">
          <div className="welcome-label">
            SAPTAGIRI STATE RECRUITMENT BOARD
          </div>

          <h1>Candidate Application</h1>

          <p>
            Welcome to the recruitment application portal.
            Please provide your details carefully.
          </p>
        </section>

        {isSubmitted ? (
          <section className="success-card" role="status">
            <div className="success-icon">✓</div>

            <h2>Application Submitted Successfully!</h2>

            <p className="success-description">
              Your application has been received by the
              Saptagiri State Recruitment Board.
            </p>

            <div className="success-details">
              <div className="success-detail-row">
                <span>Application status</span>
                <strong className="received-status">Received</strong>
              </div>

              <div className="success-detail-row">
                <span>Registered email</span>
                <strong>{form.email}</strong>
              </div>
            </div>

            <p className="success-note">
              Please keep your registered email address and
              mobile number accessible for future communication.
              Further examination updates will be announced
              through the official portal.
            </p>

            <strong className="thank-you">
              Thank you for applying!
            </strong>
          </section>
        ) : (
          <form className="form-card" onSubmit={handleSubmit}>
            <div className="form-heading">
              <div>
                <h2>Application Details</h2>
                <p>
                  Fields marked with <span>*</span> are mandatory.
                </p>
              </div>

              <span className="step-label">Step 1 of 1</span>
            </div>

            <div className="section">
              <div className="section-heading">
                <span className="section-number">01</span>
                <div>
                  <h3>Personal Information</h3>
                  <p>Enter your personal and contact details.</p>
                </div>
              </div>

              <div className="form-grid">
                <label>
                  Full Name <span>*</span>
                  <input
                    type="text"
                    name="name"
                    value={form.name}
                    onChange={handleChange}
                    placeholder="Enter your full name"
                    required
                  />
                </label>

                <label>
                  Date of Birth <span>*</span>
                  <input
                    type="date"
                    name="dob"
                    value={form.dob}
                    onChange={handleChange}
                    max={new Date().toISOString().split('T')[0]}
                    required
                  />
                </label>

                <label>
                  Email Address <span>*</span>
                  <input
                    type="email"
                    name="email"
                    value={form.email}
                    onChange={handleChange}
                    placeholder="example@email.com"
                    required
                  />
                </label>

                <label>
                  Mobile Number <span>*</span>
                  <input
                    type="tel"
                    name="mobile"
                    value={form.mobile}
                    onChange={handleChange}
                    placeholder="10-digit mobile number"
                    maxLength="10"
                    required
                  />
                </label>
              </div>
            </div>

            <div className="section">
              <div className="section-heading">
                <span className="section-number">02</span>
                <div>
                  <h3>Photograph Upload</h3>
                  <p>Upload your recent passport-size photograph.</p>
                </div>
              </div>

              <label className="upload-box">
                <div className="upload-icon">↑</div>

                <strong>
                  {photo ? photo.name : 'Choose a photograph'}
                </strong>

                <span>
                  {photo
                    ? 'Photograph selected'
                    : 'Click here to browse your files'}
                </span>

                <small>Supported formats: JPG, PNG · Maximum size: 2 MB</small>

                <input
                  type="file"
                  accept="image/jpeg,image/png"
                  onChange={handlePhotoChange}
                />
              </label>
            </div>

            <div className="section">
              <div className="section-heading">
                <span className="section-number">03</span>
                <div>
                  <h3>Examination Centre Preferences</h3>
                  <p>
                    Select three different districts in order of preference.
                  </p>
                </div>
              </div>

              <div className="form-grid">
                {[1, 2, 3].map((number) => (
                  <label key={number}>
                    Preference {number} <span>*</span>

                    <select
                      name={`district${number}`}
                      value={form[`district${number}`]}
                      onChange={handleChange}
                      required
                    >
                      <option value="">Select district</option>

                      {districts.map((district) => (
                        <option key={district} value={district}>
                          {district}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>

              <label className="accessibility">
                <input
                  type="checkbox"
                  name="accessibility"
                  checked={form.accessibility}
                  onChange={handleChange}
                />

                <span>
                  I require accessibility accommodation at the
                  examination centre.
                </span>
              </label>
            </div>

            <div className="fee-note">
              <div>
                <strong>Examination Fee</strong>
                <p>
                  Eligible candidates are entitled to a full fee waiver.
                </p>
              </div>

              <strong className="fee-amount">₹500</strong>
            </div>

            {message && (
              <div className="form-message" role="alert">
                {message}
              </div>
            )}

            <div className="submit-area">
              <p>
                Please review your details before submitting.
              </p>

              <button type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Submitting application...' : 'Submit Application'}
                {!isSubmitting && <span>→</span>}
              </button>
            </div>

            <p className="privacy-note">
              Your application details are collected for recruitment
              examination processing.
            </p>
          </form>
        )}
      </main>

      <footer className="footer">
        <p>
          © 2026 Saptagiri State Recruitment Board. All rights reserved.
        </p>
        <span>ParikshaHub Recruitment Portal</span>
      </footer>
    </div>
  );
}

export default App;
