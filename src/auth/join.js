import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import logo from "../assets/logo/logo.svg";
import { useAuth } from "../contexts/AuthContext";
import { APP_NAME } from "../config";
import { ClipLoader } from "react-spinners";
import "./styles.css";

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Join() {
  const navigate = useNavigate();
  const { join, isLoading, isAuthenticated } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (isAuthenticated) navigate("/", { replace: true });
  }, [isAuthenticated, navigate]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const errs = {};
    if (!name.trim()) errs.name = "Name is required";
    if (!emailRegex.test(email.trim())) errs.email = "Enter a valid email";
    setErrors(errs);
    if (Object.keys(errs).length === 0) join(name.trim(), email.trim());
  };

  return (
    <div className="sign-container">
      <div className="form-container">
        <div className="title-container">
          <div className="auth-logo-container">
            <img className="logo-icon" src={logo} alt="logo" />
          </div>
          <span className="sign-with">{APP_NAME}</span>
        </div>
        <form onSubmit={handleSubmit} className="sign-form">
          <div className="input-wrapper">
            <label>Your name</label>
            <input
              className="inputField"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="name"
            />
            {errors.name && <span className="error">{errors.name}</span>}
          </div>
          <div className="input-wrapper">
            <label>Email address</label>
            <input
              type="email"
              className="inputField"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email"
            />
            {errors.email && <span className="error">{errors.email}</span>}
          </div>
          <div className="input-wrapper">
            <input type="submit" value="Start chatting" />
          </div>
          <div className="new-acc-wrapper">
            <span className="join-note">
              No password needed. Friends add you by this email.
            </span>
          </div>
        </form>
      </div>
      {isLoading && (
        <div className="loading-animation-container">
          <div className="loading-animation">
            <ClipLoader color="#01A066" loading size={19} />
            <span style={{ color: "white" }}>Joining...</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default Join;
