import { API_URL } from "../../config";
import React, { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";

// IMPORT CONTEXTS
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import NameIcon from "../NameIcon";

import axios from "axios";

// SERVICES
import "./setting.css";

// ICONS
import { GoPencil } from "react-icons/go";
const Setting = () => {

  // CONTEXTS
  const { user, setUser, logOut: doLogOut } = useAuth();
  const { notifyError, notifyWarning } = useToast();
  const navigate = useNavigate();
  // states
  const [profileImage, setProfileImage] = useState(null);
  const [profile, setProfile] = useState(user?.profile);
  const [name, setName] = useState(user?.name || "");
  const [email, setEmail] = useState(user?.email || "");
  const [newName, setNewName] = useState(user?.name || "");
  const [newEmail, setNewEmail] = useState(user?.email || "");
  const fileInputRef = useRef(null);

  const [isProfileError, setIsProfileError] = useState(false);
  const [isNameChanged, setIsNameChanged] = useState(false);
  const [isEmailChanged, setIsEmailChanged] = useState(false);
  const [isProfileChanged, setIsProfileChanged] = useState(false);

  
  
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const handleProfileChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result !== profile) {
          setProfile(reader.result);
          setIsProfileChanged(true);
          setIsProfileError(false);
        }
      };
      reader.readAsDataURL(file);
      setProfileImage(file);
    }
  };

  const handleChoosePictureClick = () => {
    fileInputRef.current.click();
  };

  const saveProfilePicture = () => {
    setIsProfileChanged(false);
    updateProfile("profilePicture", profileImage);
  };

  const handleNameChange = (e) => {
    const value = e.target.value;
    setNewName(value);
    setIsNameChanged(value !== name);
  };

  const handleEmailChange = (e) => {
    const value = e.target.value;
    setNewEmail(value);
    setIsEmailChanged(value !== email);
  };

  const saveName = () => {
    setName(newName);
    setIsNameChanged(false);
    updateProfile("name", newName);
  };

  const saveEmail = async () => {
    if (!newEmail) {
      notifyError("Email required !");
    } else if (!emailRegex.test(newEmail)) {
      notifyWarning("Invalid email address !");
    } else {
      setEmail(newEmail);
      setIsEmailChanged(false);
      updateProfile("email", newEmail);
    }
  };

  const updateProfile = async (field, value) => {
    const formData = new FormData();
    const id = user.userId;
    if (field === "profilePicture" && value instanceof File) {
      formData.append("profileImage", value);
    } else {
      formData.append(field, value);
    }
    formData.append("userId", id);

    try {
      const response = await axios.patch(
        `${API_URL}/users/auth/update-user`,
        formData,
        {
          headers: {
            "Content-Type": "multipart/form-data",
          },
        }
      );

      if (response.status === 200) {
        setUser(response.data.user);

      } else {
        notifyError("Failed to update user profile.");
      }
    } catch (error) {
      notifyError(error.response?.data?.message || "Failed to update profile.");
    }
  };

  const logOut = () => {
    doLogOut();
    navigate("/join");
  };

  return (
    <div className="setting-container">
      <div className="setting-title">
        <span>Setting</span>
      </div>
      <div className="setting-user-profile-wrapper">
        <div className="setting-user-profile msg-user-profile">
          {!isProfileError ? (
            <img
              src={profile}
              onError={() => setIsProfileError(true)}
              className="setting-uPic"
              alt="User Profile"
            />
          ) : (
            <NameIcon size={100} name={name} />
          )}
          <input
            type="file"
            ref={fileInputRef}
            style={{ display: "none" }}
            onChange={handleProfileChange}
            accept="image/*"
          />
          <div
            className="msg-edit-profile-icon-wr"
            onClick={handleChoosePictureClick}
          >
            <GoPencil color="white" size={16} />
          </div>
          {isProfileChanged && (
            <button onClick={saveProfilePicture} className="save-picture-btn">
              Save Picture
            </button>
          )}
        </div>
        <div className="setting-input-box-wrapper">
          <label className="setting-label">Name</label>
          <input
            type="text"
            value={newName}
            onChange={handleNameChange}
            className="setting-input-box"
          />
          <button
            disabled={!isNameChanged}
            onClick={saveName}
            style={{
              background: isNameChanged ? "#01a066" : "",
              color: isNameChanged ? "white" : "",
            }}
          >
            Save Change
          </button>
        </div>
        <div className="setting-input-box-wrapper">
          <label className="setting-label">Email Address</label>
          <input
            type="text"
            value={newEmail}
            onChange={handleEmailChange}
            className="setting-input-box"
          />
          <button
            disabled={!isEmailChanged}
            onClick={saveEmail}
            style={{
              background: isEmailChanged ? "#01a066" : "",
              color: isEmailChanged ? "white" : "",
            }}
          >
            Save Change
          </button>
        </div>
        <div className="h-line"></div>
        <button className="msg-user-profile-logout-btn" onClick={logOut}>
          Log Out
        </button>
        <p className="lgout-note">
          After logging out, your chats will remain saved and will not be
          deleted.
        </p>
      </div>
    </div>
  );
};

export default Setting;
